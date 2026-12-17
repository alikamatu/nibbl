package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

// ComputePlatformFee calculates Nibbl's platform fee in minor units for a payment.
// Tips are 100% exempt from platform fees, even when the bill is split across shares.
func ComputePlatformFee(paymentAmount, orderTotal, orderTip int64, feeBps int) int64 {
	if paymentAmount <= 0 || orderTotal <= 0 || feeBps <= 0 {
		return 0
	}
	if orderTip < 0 {
		orderTip = 0
	}
	nonTipTotal := orderTotal - orderTip
	if nonTipTotal <= 0 {
		return 0
	}
	feeBase := nonTipTotal
	if paymentAmount < orderTotal {
		feeBase = (paymentAmount*nonTipTotal + orderTotal/2) / orderTotal
	}
	if feeBase > paymentAmount {
		feeBase = paymentAmount
	}
	if feeBase <= 0 {
		return 0
	}
	return money.Pct(feeBase, feeBps)
}

type PayStart struct {
	Order            model.Order    `json:"order"`
	AuthorizationURL string         `json:"authorizationUrl,omitempty"`
	Reference        string         `json:"reference,omitempty"`
	Receipt          *model.Receipt `json:"receipt,omitempty"`
}

func (s *Service) StartPayment(ctx context.Context, token string, orderID primitive.ObjectID, method, channel, splitID, email string) (PayStart, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return PayStart{}, err
	}
	var order model.Order
	err = s.c("orders").FindOne(ctx, bson.M{"_id": orderID, "restaurantId": tc.Restaurant.ID, "tableId": tc.Table.ID}).Decode(&order)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return PayStart{}, E(404, "We couldn't find that order.")
	}
	if err != nil {
		return PayStart{}, err
	}
	order.Normalize()
	if order.PaymentStatus == model.PayPaid {
		var rec model.Receipt
		if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec); err == nil {
			return PayStart{Order: order, Receipt: &rec}, nil
		}
		return PayStart{Order: order}, nil
	}
	if order.Status == model.OrderCancelled {
		return PayStart{}, E(409, "This order was cancelled.")
	}
	if method == "pay_later" || method == model.PayLater {
		now := s.now()
		order.PaymentStatus = model.PayLater
		order.UpdatedAt = now
		set := bson.M{"paymentStatus": model.PayLater, "updatedAt": now}
		promoted := order.Status == model.OrderAwaitingPayment
		if promoted {
			order.Status = model.OrderNew
			set["status"] = model.OrderNew
		}
		_, err = s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": set})
		if err != nil {
			return PayStart{}, err
		}
		if promoted {
			_, _ = s.c("tables").UpdateByID(ctx, order.TableID, bson.M{"$set": bson.M{"status": "occupied"}})
		}
		s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
		return PayStart{Order: order}, nil
	}
	callback := fmt.Sprintf("%s/pay/return?reference=%%s&token=%s&order=%s", s.Cfg.AppBaseURL, token, order.ID.Hex())
	return s.beginPayment(ctx, tc.Restaurant, order, channel, splitID, email, callback, "")
}

// beginPayment starts a Paystack checkout for an order (or one share of it).
// callback is the return page with "%s" where the reference goes. next is
// the page the mock checkout returns to, for orders not tied to a table.
func (s *Service) beginPayment(ctx context.Context, rest model.Restaurant, order model.Order, channel, splitID, email, callback, next string) (PayStart, error) {
	amount := order.Total
	if splitID != "" {
		found := false
		for _, sp := range order.Splits {
			if sp.ID == splitID {
				if sp.Status == model.PayPaid {
					return PayStart{}, E(409, "That share is already paid.")
				}
				amount = sp.Amount
				found = true
			}
		}
		if !found {
			return PayStart{}, E(404, "We couldn't find that share.")
		}
	}
	if amount <= 0 {
		return s.settleFree(ctx, order)
	}
	payMethod := "card"
	if channel == "mobile_money" {
		payMethod = "mobile_money"
	}
	feeBps := model.PlanSpecFor(rest.Plan).OnlineFeeBps
	fee := ComputePlatformFee(amount, order.Total, order.Tip, feeBps)
	ref := "nibbl_" + primitive.NewObjectID().Hex()
	payment := model.Payment{
		ID:           primitive.NewObjectID(),
		RestaurantID: order.RestaurantID,
		OrderID:      order.ID,
		SplitID:      splitID,
		Reference:    ref,
		Provider:     "paystack",
		Method:       payMethod,
		Amount:       amount,
		PlatformFee:  fee,
		Status:       model.PayPending,
		CreatedAt:    s.now(),
	}
	if _, err := s.c("payments").InsertOne(ctx, payment); err != nil {
		return PayStart{}, err
	}
	_, _ = s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": bson.M{"paymentStatus": model.PayPending, "updatedAt": s.now()}})
	order.PaymentStatus = model.PayPending
	if s.Pay == nil || s.Pay.Mock() {
		q := "?reference=" + ref + "&channel=" + payMethod
		if next != "" {
			q += "&next=" + url.QueryEscape(next)
		}
		return PayStart{
			Order:            order,
			Reference:        ref,
			AuthorizationURL: s.Cfg.AppBaseURL + "/pay/mock" + q,
		}, nil
	}
	if email == "" && !order.GuestProfileID.IsZero() {
		var gp model.GuestProfile
		if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": order.GuestProfileID, "restaurantId": order.RestaurantID}).Decode(&gp); err == nil && gp.Email != "" {
			email = gp.Email
		}
	}
	if email == "" {
		email = "guest@nibbl.menu"
	}
	channels := []string{"card", "mobile_money"}
	switch channel {
	case "mobile_money":
		channels = []string{"mobile_money"}
	case "card":
		channels = []string{"card"}
	}
	subaccount := ""
	if code := strings.TrimSpace(rest.PaystackSubaccountCode); code != "" && !strings.HasPrefix(code, "ACCT_mock_") {
		subaccount = code
	}
	authURL, err := s.Pay.Initialize(ctx, pay.InitInput{
		Email:             email,
		Amount:            amount,
		Currency:          rest.Currency,
		Reference:         ref,
		CallbackURL:       fmt.Sprintf(callback, ref),
		Channels:          channels,
		Subaccount:        subaccount,
		TransactionCharge: fee,
		Metadata: map[string]any{
			"restaurantId":   order.RestaurantID.Hex(),
			"restaurantName": rest.Name,
			"orderId":        order.ID.Hex(),
			"orderNumber":    order.Number,
			"tableLabel":     order.TableLabel,
			"splitId":        splitID,
			"tip":            order.Tip,
			"platformFee":    fee,
		},
	})
	if err != nil {
		log.Printf("paystack initialize (%s): %v", ref, err)
		return PayStart{}, E(502, "Your payment didn't go through. Try another way to pay, or pay at the counter.")
	}
	return PayStart{Order: order, Reference: ref, AuthorizationURL: authURL}, nil
}

func (s *Service) settleFree(ctx context.Context, order model.Order) (PayStart, error) {
	ref := "free_" + order.ID.Hex()
	_, err := s.c("payments").InsertOne(ctx, model.Payment{
		ID: primitive.NewObjectID(), RestaurantID: order.RestaurantID, OrderID: order.ID,
		Reference: ref, Provider: "nibbl", Method: "coupon", Amount: 0, Status: model.PayPending, CreatedAt: s.now(),
	})
	if err != nil && !mongo.IsDuplicateKeyError(err) {
		return PayStart{}, err
	}
	o, rec, err := s.ConfirmReference(ctx, ref, "coupon")
	return PayStart{Order: o, Receipt: rec, Reference: ref}, err
}

func (s *Service) MarkCounterPaid(ctx context.Context, actor Actor, orderID primitive.ObjectID) (model.Order, *model.Receipt, error) {
	if err := actor.Need(rbac.OrdersPayment); err != nil {
		return model.Order{}, nil, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, nil, err
	}
	if order.PaymentStatus == model.PayPaid {
		var rec model.Receipt
		if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec); err != nil {
			return order, nil, nil
		}
		return order, &rec, nil
	}
	if order.Status == model.OrderCancelled {
		return model.Order{}, nil, E(409, "This order was cancelled.")
	}
	remaining := order.Total
	for _, sp := range order.Splits {
		if sp.Status == model.PayPaid {
			remaining -= sp.Amount
		}
	}
	if remaining < 0 {
		remaining = 0
	}
	ref := "counter_" + order.ID.Hex()
	err = s.c("payments").FindOne(ctx, bson.M{"reference": ref}).Err()
	if errors.Is(err, mongo.ErrNoDocuments) {
		_, err = s.c("payments").InsertOne(ctx, model.Payment{
			ID: primitive.NewObjectID(), RestaurantID: order.RestaurantID, OrderID: order.ID,
			Reference: ref, Provider: "counter", Method: "counter", Amount: remaining,
			Status: model.PayPending, CreatedAt: s.now(),
		})
		if err != nil && !mongo.IsDuplicateKeyError(err) {
			return model.Order{}, nil, err
		}
	} else if err != nil {
		return model.Order{}, nil, err
	}
	return s.ConfirmReference(ctx, ref, "counter")
}

func (s *Service) ConfirmReference(ctx context.Context, reference, method string) (model.Order, *model.Receipt, error) {
	var outOrder model.Order
	var outReceipt *model.Receipt
	var rest model.Restaurant
	var paidProfile *model.GuestProfile
	var autoReceiptPhone string
	justPaid := false
	var latePaid *model.Payment
	err := s.tx(ctx, func(ctx mongo.SessionContext) error {
		var payment model.Payment
		err := s.c("payments").FindOne(ctx, bson.M{"reference": reference}).Decode(&payment)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return E(404, "We couldn't find that payment.")
		}
		if err != nil {
			return err
		}
		if payment.AutoSendReceipt && payment.MoMoPhone != "" {
			autoReceiptPhone = payment.MoMoPhone
		}
		if method == "" {
			method = payment.Method
		}
		var order model.Order
		if err := s.c("orders").FindOne(ctx, bson.M{"_id": payment.OrderID}).Decode(&order); err != nil {
			return err
		}
		order.Normalize()
		rest, err = s.restaurant(ctx, order.RestaurantID)
		if err != nil {
			return err
		}
		if order.PaymentStatus == model.PayPaid || payment.Status == "success" {
			outOrder = order
			var rec model.Receipt
			if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec); err == nil {
				outReceipt = &rec
			}
			if payment.Status != "success" && order.PaymentStatus == model.PayPaid {
				now := s.now()
				_, _ = s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "success", "paidAt": now, "method": method}})
			}
			return nil
		}
		if order.Status == model.OrderCancelled {
			// Money arrived for an order that was already cancelled (say an
			// unpaid online order that expired): record it, then refund it.
			now := s.now()
			if _, err := s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "success", "paidAt": now, "method": method}}); err != nil {
				return err
			}
			payment.Status = "success"
			latePaid = &payment
			outOrder = order
			return nil
		}
		now := s.now()
		if _, err := s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "success", "paidAt": now, "method": method}}); err != nil {
			return err
		}
		fully, err := applySplit(&order, payment, method, reference)
		if err != nil {
			return err
		}
		if !fully {
			order.PaymentStatus = model.PayPartial
			order.UpdatedAt = now
			_, err = s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": bson.M{
				"paymentStatus": model.PayPartial, "splits": order.Splits, "updatedAt": now,
			}})
			outOrder = order
			return err
		}
		rec, gp, err := s.finishPaid(ctx, &order, &rest, method, now)
		if err != nil {
			return err
		}
		outOrder = order
		outReceipt = rec
		paidProfile = gp
		justPaid = true
		return nil
	})
	if err != nil {
		return model.Order{}, nil, err
	}
	if latePaid != nil {
		s.refundLatePayment(ctx, outOrder, *latePaid)
		return outOrder, nil, &OpError{Code: 409, Reason: "refunded_late",
			Msg: "This order was cancelled before your payment arrived, so your money is being refunded."}
	}
	if outReceipt != nil && outReceipt.PDFKey == "" {
		s.attachPDF(ctx, outReceipt)
	}
	if justPaid && outReceipt != nil && paidProfile != nil {
		s.emailGuestReceipt(ctx, rest, *paidProfile, *outReceipt)
	}
	if justPaid && outReceipt != nil && autoReceiptPhone != "" {
		s.sendReceiptByPhone(ctx, rest, paidProfile, *outReceipt, autoReceiptPhone, "")
	}
	if outOrder.Status != model.OrderAwaitingPayment {
		if outOrder.Status == model.OrderNew && !outOrder.TableID.IsZero() {
			_, _ = s.c("tables").UpdateByID(ctx, outOrder.TableID, bson.M{"$set": bson.M{"status": "occupied"}})
		}
		s.emit(outOrder.RestaurantID, outOrder.TableID, "orders.changed", outOrder)
	}
	return outOrder, outReceipt, nil
}

func applySplit(order *model.Order, payment model.Payment, method, reference string) (bool, error) {
	if len(order.Splits) == 0 {
		if payment.Amount < order.Total && method != "coupon" {
			return false, E(409, "The payment amount doesn't match the order.")
		}
		return true, nil
	}
	if payment.SplitID == "" {
		for i := range order.Splits {
			if order.Splits[i].Status != model.PayPaid {
				order.Splits[i].Status = model.PayPaid
				order.Splits[i].Method = method
				order.Splits[i].Reference = reference
			}
		}
		return true, nil
	}
	paidSum := int64(0)
	matched := false
	for i := range order.Splits {
		if order.Splits[i].ID == payment.SplitID {
			order.Splits[i].Status = model.PayPaid
			order.Splits[i].Method = method
			order.Splits[i].Reference = reference
			matched = true
		}
		if order.Splits[i].Status == model.PayPaid {
			paidSum += order.Splits[i].Amount
		}
	}
	if !matched {
		return false, E(404, "We couldn't find that share.")
	}
	return paidSum >= order.Total, nil
}

func (s *Service) finishPaid(ctx mongo.SessionContext, order *model.Order, rest *model.Restaurant, method string, now time.Time) (*model.Receipt, *model.GuestProfile, error) {
	if !order.CouponCodeID.IsZero() {
		var cc model.CouponCode
		if err := s.c("coupon_codes").FindOne(ctx, bson.M{"_id": order.CouponCodeID}).Decode(&cc); err == nil {
			if cc.OneTime {
				if _, err := s.c("coupon_codes").UpdateOne(ctx,
					bson.M{"_id": order.CouponCodeID, "status": bson.M{"$in": []string{model.CouponReserved, model.CouponIssued}}},
					bson.M{"$set": bson.M{
						"status":          model.CouponRedeemed,
						"redeemedAt":      now,
						"redeemedOrderId": order.ID,
						"discount":        order.Discount,
						"orderTotal":      order.Total,
						"totalDiscount":   order.Discount,
						"totalRevenue":    order.Total,
						"usedCount":       1,
					}},
				); err != nil {
					return nil, nil, err
				}
			} else {
				set := bson.M{
					"redeemedAt":      now,
					"redeemedOrderId": order.ID,
					"discount":        order.Discount,
					"orderTotal":      order.Total,
				}
				if cc.MaxUses > 0 && cc.UsedCount >= cc.MaxUses {
					set["status"] = model.CouponRedeemed
				}
				if _, err := s.c("coupon_codes").UpdateByID(ctx, order.CouponCodeID, bson.M{
					"$set": set,
					"$inc": bson.M{
						"totalDiscount": order.Discount,
						"totalRevenue":  order.Total,
					},
				}); err != nil {
					return nil, nil, err
				}
			}
		}
	}
	var profile model.GuestProfile
	hasGuest := !order.GuestProfileID.IsZero()
	if hasGuest {
		if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": order.GuestProfileID, "restaurantId": order.RestaurantID}).Decode(&profile); err != nil {
			return nil, nil, err
		}
		if err := s.bumpGuest(ctx, &profile, *order, now); err != nil {
			return nil, nil, err
		}
		if profile.Name != "" {
			order.GuestName = profile.Name
		}
	}
	issued, err := s.issueNextCoupon(ctx, *rest, *order, profile, hasGuest, now)
	if err != nil {
		return nil, nil, err
	}
	num, err := s.nextReceiptNumber(ctx, rest)
	if err != nil {
		return nil, nil, err
	}
	recAddr := rest.Address
	recPhone := rest.Phone
	recEmail := rest.ContactEmail
	recBranchName := ""
	if !order.BranchID.IsZero() {
		var br model.Branch
		if s.c("branches").FindOne(ctx, bson.M{"_id": order.BranchID, "restaurantId": order.RestaurantID}).Decode(&br) == nil {
			recBranchName = br.Name
			if strings.TrimSpace(br.Address) != "" {
				recAddr = br.Address
				if strings.TrimSpace(br.City) != "" && !strings.Contains(strings.ToLower(recAddr), strings.ToLower(br.City)) {
					recAddr += ", " + br.City
				}
			}
			if strings.TrimSpace(br.Phone) != "" {
				recPhone = br.Phone
			}
			if strings.TrimSpace(br.Email) != "" {
				recEmail = br.Email
			}
		}
	}
	rec := &model.Receipt{
		ID:             primitive.NewObjectID(),
		RestaurantID:   order.RestaurantID,
		BranchID:       order.BranchID,
		OrderID:        order.ID,
		Number:         num,
		GuestName:      order.GuestName,
		GuestProfileID: order.GuestProfileID,
		TableLabel:     order.TableLabel,
		Lines:          order.Lines,
		Subtotal:       order.Subtotal,
		Discount:       order.Discount,
		CouponLabel:    order.CouponLabel,
		ServiceCharge:  order.ServiceCharge,
		ServiceBps:     rest.ServiceChargeBps,
		Tax:            order.Tax,
		TaxLabel:       rest.TaxLabel,
		Tip:            order.Tip,
		Total:          order.Total,
		PaymentMethod:  method,
		CashTendered:   order.CashTendered,
		CashChange:     order.CashChange,
		CouponCode:     issued.Code,
		CouponOffer:    issued.Offer,
		CouponTerms:    issued.Terms,
		CreatedAt:      now,
		RestaurantName: rest.Name,
		BranchName:     recBranchName,
		Address:        recAddr,
		Phone:          recPhone,
		ContactEmail:   recEmail,
		Website:        rest.Website,
		LogoURL:        rest.LogoURL,
		LogoKey:        rest.LogoKey,
		Currency:       rest.Currency,
	}
	rec.LinkToken = newLinkToken()
	rec.OrderType = order.Type
	if order.Fulfilment != nil {
		rec.DeliveryFee = order.Fulfilment.DeliveryFee
	}
	if rest.ReceiptQR {
		rec.VerifyURL = s.Cfg.AppBaseURL + "/verify/" + rec.LinkToken
	}
	if _, err := s.c("receipts").InsertOne(ctx, rec); err != nil {
		return nil, nil, err
	}
	order.PaymentStatus = model.PayPaid
	order.PaymentMethod = method
	order.PaidAt = &now
	order.UpdatedAt = now
	set := bson.M{
		"paymentStatus": model.PayPaid,
		"paymentMethod": method,
		"paidAt":        now,
		"updatedAt":     now,
		"splits":        order.Splits,
		"guestName":     order.GuestName,
	}
	if order.Status == model.OrderAwaitingPayment {
		order.Status = model.OrderNew
		set["status"] = model.OrderNew
	}
	if _, err := s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": set}); err != nil {
		return nil, nil, err
	}
	if issued.Code != "" && hasGuest && profile.Consent && model.PlanAtLeast(rest.Plan, model.PlanPro) {
		if err := s.scheduleWinback(ctx, *rest, profile, *order, issued, now); err != nil {
			return nil, nil, err
		}
	}
	if hasGuest {
		return rec, &profile, nil
	}
	return rec, nil, nil
}

func (s *Service) emailGuestReceipt(ctx context.Context, rest model.Restaurant, profile model.GuestProfile, rec model.Receipt) {
	if profile.Email == "" {
		return
	}
	brand := s.brand()
	unsub := ""
	if profile.UnsubToken != "" {
		unsub = brand.Link("/unsubscribe/" + profile.UnsubToken)
	}
	m := brand.GuestReceipt(
		messaging.Person{Name: profile.Name, Email: profile.Email},
		rest.Name, rec.Number, rec.TableLabel,
		money.Format(rec.Total, rest.Currency),
		brand.Link("/r/"+receiptRef(rec)),
		unsub,
	)
	_ = s.sendGuestEmail(ctx, rest, profile.ID, primitive.NilObjectID, profile.Email, m)
}

func (s *Service) bumpGuest(ctx context.Context, profile *model.GuestProfile, order model.Order, now time.Time) error {
	visits := profile.VisitCount + 1
	tag := "new"
	if visits >= 2 {
		tag = "regular"
	}
	tags := []string{tag}
	for _, t := range profile.Tags {
		if t != "new" && t != "regular" && t != "lapsed" {
			tags = append(tags, t)
		}
	}
	favID, favName := order.Lines[0].ItemID, order.Lines[0].Name
	best := 0
	for _, ln := range order.Lines {
		if ln.Qty > best {
			best = ln.Qty
			favID = ln.ItemID
			favName = ln.Name
		}
	}
	profile.VisitCount = visits
	profile.TotalSpend += order.Total
	profile.LastVisit = &now
	profile.Tags = tags
	profile.FavouriteItemID = favID
	profile.FavouriteName = favName
	_, err := s.c("guest_profiles").UpdateByID(ctx, profile.ID, bson.M{"$set": bson.M{
		"visitCount": visits, "totalSpend": profile.TotalSpend, "lastVisit": now,
		"tags": tags, "favouriteItemId": favID, "favouriteName": favName,
	}})
	return err
}

func (s *Service) attachPDF(ctx context.Context, rec *model.Receipt) {
	if s.Store == nil {
		return
	}
	b, err := renderReceipt(ctx, s, *rec)
	if err != nil {
		log.Printf("receipt pdf: %v", err)
		return
	}
	key := "receipts/" + rec.ID.Hex() + ".pdf"
	if _, err := s.Store.Put(ctx, key, bytes.NewReader(b), "application/pdf"); err != nil {
		log.Printf("receipt store: %v", err)
		return
	}
	rec.PDFKey = key
	_, _ = s.c("receipts").UpdateByID(ctx, rec.ID, bson.M{"$set": bson.M{"pdfKey": key}})
}

type paystackEvent struct {
	Event string `json:"event"`
	Data  struct {
		ID        int64  `json:"id"`
		Reference string `json:"reference"`
		Amount    int64  `json:"amount"`
		Status    string `json:"status"`
		Channel   string `json:"channel"`
	} `json:"data"`
}

// ApplyWebhook verifies a Paystack signature and confirms the payment once.
func (s *Service) ApplyWebhook(ctx context.Context, body []byte, signature string) error {
	if !pay.VerifySignature(s.Cfg.PaystackSecret, body, signature) {
		return E(401, "That payment notice couldn't be verified.")
	}
	var ev paystackEvent
	if err := json.Unmarshal(body, &ev); err != nil {
		return E(400, "That payment notice could not be read.")
	}
	if refundEvent(ev.Event) {
		var re struct {
			Data refundEventData `json:"data"`
		}
		if err := json.Unmarshal(body, &re); err != nil {
			return E(400, "That refund notice could not be read.")
		}
		return s.ApplyRefundEvent(ctx, ev.Event, re.Data.TransactionReference, re.Data.Amount)
	}
	if ev.Event != "charge.success" || ev.Data.Status != "success" {
		return nil
	}
	if strings.HasPrefix(ev.Data.Reference, "sub_") {
		if err := s.applyBillingWebhook(ctx, ev.Data.Reference, ev.Data.Amount, ev.Data.Channel); err != nil {
			return err
		}
		key := fmt.Sprintf("paystack:%s", ev.Data.Reference)
		if ev.Data.ID != 0 {
			key = fmt.Sprintf("paystack:%d", ev.Data.ID)
		}
		_, _ = s.c("webhook_events").InsertOne(ctx, bson.M{"_id": key, "reference": ev.Data.Reference, "receivedAt": s.now()})
		return nil
	}
	var payment model.Payment
	err := s.c("payments").FindOne(ctx, bson.M{"reference": ev.Data.Reference}).Decode(&payment)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return E(404, "We couldn't find that payment.")
	}
	if err != nil {
		return err
	}
	if ev.Data.Amount != payment.Amount {
		return E(409, "The payment amount doesn't match the order.")
	}
	method := payment.Method
	switch ev.Data.Channel {
	case "mobile_money":
		method = "mobile_money"
	case "card":
		method = "card"
	}
	if _, _, err = s.ConfirmReference(ctx, ev.Data.Reference, method); err != nil {
		var op *OpError
		if !errors.As(err, &op) || op.Reason != "refunded_late" {
			return err
		}
	}
	key := fmt.Sprintf("paystack:%s", ev.Data.Reference)
	if ev.Data.ID != 0 {
		key = fmt.Sprintf("paystack:%d", ev.Data.ID)
	}
	_, _ = s.c("webhook_events").InsertOne(ctx, bson.M{"_id": key, "reference": ev.Data.Reference, "receivedAt": s.now()})
	return nil
}

// PaymentStatus is the public poll used by the return page.
func (s *Service) PaymentStatus(ctx context.Context, reference string) (map[string]any, error) {
	var payment model.Payment
	err := s.c("payments").FindOne(ctx, bson.M{"reference": reference}).Decode(&payment)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, E(404, "We couldn't find that payment.")
	}
	if err != nil {
		return nil, err
	}
	var order model.Order
	_ = s.c("orders").FindOne(ctx, bson.M{"_id": payment.OrderID}).Decode(&order)
	var table model.Table
	_ = s.c("tables").FindOne(ctx, bson.M{"_id": order.TableID}).Decode(&table)
	var rest model.Restaurant
	_ = s.c("restaurants").FindOne(ctx, bson.M{"_id": payment.RestaurantID}).Decode(&rest)
	out := map[string]any{
		"status":         payment.Status,
		"orderId":        order.ID.Hex(),
		"orderStatus":    order.Status,
		"paymentStatus":  order.PaymentStatus,
		"tableToken":     table.Token,
		"tableLabel":     order.TableLabel,
		"restaurantName": rest.Name,
		"currency":       rest.Currency,
		"amount":         payment.Amount,
		"tip":            order.Tip,
		"platformFee":    payment.PlatformFee,
		"channel":        payment.Method,
		"reference":      reference,
	}
	var rec model.Receipt
	if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec); err == nil {
		out["receiptNumber"] = rec.Number
		out["receiptRef"] = receiptRef(rec)
	}
	return out, nil
}

// VerifyPayment confirms a Paystack reference directly with Paystack's verify
// API (used by /pay/return so guests don't have to wait on webhook latency).
func (s *Service) VerifyPayment(ctx context.Context, reference string) (map[string]any, error) {
	if reference == "" {
		return nil, E(400, "Missing payment reference.")
	}
	var payment model.Payment
	err := s.c("payments").FindOne(ctx, bson.M{"reference": reference}).Decode(&payment)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, E(404, "We couldn't find that payment.")
	}
	if err != nil {
		return nil, err
	}
	if payment.Status == "success" || s.Pay == nil || s.Pay.Mock() {
		return s.PaymentStatus(ctx, reference)
	}
	tx, err := s.Pay.VerifyTransaction(ctx, reference)
	if err != nil {
		// Return current local status with a soft hint so /pay/return can keep polling.
		out, stErr := s.PaymentStatus(ctx, reference)
		if stErr != nil {
			return nil, stErr
		}
		out["gatewayMessage"] = err.Error()
		return out, nil
	}
	switch tx.Status {
	case "success":
		if tx.Amount != payment.Amount {
			return nil, E(409, "The payment amount doesn't match the order.")
		}
		method := payment.Method
		switch tx.Channel {
		case "mobile_money":
			method = "mobile_money"
		case "card":
			method = "card"
		}
		if _, _, err := s.ConfirmReference(ctx, reference, method); err != nil {
			return nil, err
		}
	case "failed", "abandoned", "reversed":
		_, _ = s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "failed"}})
		out, stErr := s.PaymentStatus(ctx, reference)
		if stErr != nil {
			return nil, stErr
		}
		out["status"] = "failed"
		if tx.GatewayResponse != "" {
			out["gatewayMessage"] = tx.GatewayResponse
		}
		return out, nil
	}
	out, stErr := s.PaymentStatus(ctx, reference)
	if stErr != nil {
		return nil, stErr
	}
	if tx.GatewayResponse != "" {
		out["gatewayMessage"] = tx.GatewayResponse
	}
	return out, nil
}
