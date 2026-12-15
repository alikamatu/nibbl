package service

import (
	"context"
	"errors"
	"strings"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

type MoMoPromptInput struct {
	Phone           string `json:"phone"`
	Provider        string `json:"provider"` // mtn | vod | atl (optional; auto-detected if empty)
	Email           string `json:"email"`
	AutoSendReceipt bool   `json:"autoSendReceipt"`
}

type MoMoPromptResult struct {
	Order        model.Order    `json:"order"`
	Receipt      *model.Receipt `json:"receipt,omitempty"`
	Reference    string         `json:"reference"`
	ChargeStatus string         `json:"chargeStatus"` // pay_offline | send_otp | success | pending | failed
	DisplayText  string         `json:"displayText"`
	Phone        string         `json:"phone"`
	Provider     string         `json:"provider"`
	PaystackMode string         `json:"paystackMode"` // live | test | mock
	CanSimulate  bool           `json:"canSimulate"`
}

func (s *Service) paystackMode() string {
	if s.Pay == nil {
		return "mock"
	}
	return s.Pay.EffectiveMode()
}

// StartOrderMoMoPrompt triggers a direct Paystack Mobile Money USSD prompt on the buyer's handset
// for an existing unpaid order (POS Walk-in, Phone, or Dine-in table tab).
func (s *Service) StartOrderMoMoPrompt(ctx context.Context, actor Actor, orderID primitive.ObjectID, in MoMoPromptInput) (MoMoPromptResult, error) {
	if err := actor.Need(rbac.OrdersPayment); err != nil {
		return MoMoPromptResult{}, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return MoMoPromptResult{}, err
	}
	if order.PaymentStatus == model.PayPaid {
		var rec model.Receipt
		var recPtr *model.Receipt
		if s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec) == nil {
			recPtr = &rec
		}
		return MoMoPromptResult{
			Order:        order,
			Receipt:      recPtr,
			ChargeStatus: "success",
			DisplayText:  "This order is already paid.",
			PaystackMode: s.paystackMode(),
		}, nil
	}
	if order.Status == model.OrderCancelled {
		return MoMoPromptResult{}, E(409, "This order was cancelled.")
	}

	rawPhone := strings.TrimSpace(in.Phone)
	if rawPhone == "" {
		rawPhone = strings.TrimSpace(order.GuestPhone)
	}
	phone, err := pay.NormalizeGhanaMoMoPhone(rawPhone)
	if err != nil {
		return MoMoPromptResult{}, E(400, err.Error())
	}
	provider := pay.NormalizeMoMoProvider(in.Provider)
	if provider == "" {
		provider = pay.DetectGhanaMoMoProvider(phone)
	}
	if provider == "" {
		return MoMoPromptResult{}, E(400, "Select the guest's Mobile Money network (MTN, Telecel, or ATMoney).")
	}

	rest, err := s.restaurant(ctx, order.RestaurantID)
	if err != nil {
		return MoMoPromptResult{}, err
	}

	// Link guest phone & profile so CRM and receipts stay connected to this MoMo buyer.
	guestEmail := strings.TrimSpace(in.Email)
	if p, perr := s.upsertGuestProfile(ctx, rest.ID, order.GuestName, phone, guestEmail, true); perr == nil {
		set := bson.M{"guestPhone": phone, "guestProfileId": p.ID}
		if order.GuestName == "" && p.Name != "" {
			order.GuestName = p.Name
			set["guestName"] = p.Name
		}
		order.GuestPhone = phone
		order.GuestProfileID = p.ID
		_, _ = s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": set})
	}

	amount := order.Total
	for _, sp := range order.Splits {
		if sp.Status == model.PayPaid {
			amount -= sp.Amount
		}
	}
	if amount <= 0 {
		return MoMoPromptResult{}, E(409, "Nothing left to pay on this order.")
	}

	feeBps := model.PlanSpecFor(rest.Plan).OnlineFeeBps
	fee := ComputePlatformFee(amount, order.Total, order.Tip, feeBps)
	ref := "nibbl_momo_" + primitive.NewObjectID().Hex()
	now := s.now()

	payment := model.Payment{
		ID:              primitive.NewObjectID(),
		RestaurantID:    order.RestaurantID,
		OrderID:         order.ID,
		Reference:       ref,
		Provider:        "paystack_momo",
		Method:          "mobile_money",
		MoMoPhone:       phone,
		MoMoProvider:    provider,
		AutoSendReceipt: in.AutoSendReceipt,
		Amount:          amount,
		PlatformFee:     fee,
		Status:          model.PayPending,
		CreatedAt:       now,
	}
	if _, err := s.c("payments").InsertOne(ctx, payment); err != nil {
		return MoMoPromptResult{}, err
	}

	email := guestEmail
	if email == "" || !paystackEmailOK(email) {
		email = "momo-" + phone + "@nibbl.menu"
	}
	subaccount := ""
	if code := strings.TrimSpace(rest.PaystackSubaccountCode); code != "" && !strings.HasPrefix(code, "ACCT_mock_") {
		subaccount = code
	}

	chargeRes, err := s.Pay.ChargeMobileMoney(ctx, pay.MoMoChargeInput{
		Email:             email,
		Amount:            amount,
		Currency:          rest.Currency,
		Reference:         ref,
		Phone:             phone,
		Provider:          provider,
		Subaccount:        subaccount,
		TransactionCharge: fee,
		Metadata: map[string]any{
			"restaurantId":   order.RestaurantID.Hex(),
			"restaurantName": rest.Name,
			"orderId":        order.ID.Hex(),
			"orderNumber":    order.Number,
			"tableLabel":     order.TableLabel,
			"channel":        order.Channel,
			"momoPhone":      phone,
			"momoProvider":   provider,
		},
	})
	if err != nil {
		_, _ = s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "failed"}})
		return MoMoPromptResult{}, E(502, err.Error())
	}

	mode := s.paystackMode()
	canSim := mode != "live"

	if chargeRes.Status == "success" {
		paidOrder, rec, cerr := s.ConfirmReference(ctx, ref, "mobile_money")
		if cerr != nil {
			return MoMoPromptResult{}, cerr
		}
		return MoMoPromptResult{
			Order:        paidOrder,
			Receipt:      rec,
			Reference:    ref,
			ChargeStatus: "success",
			DisplayText:  "Mobile Money payment confirmed.",
			Phone:        phone,
			Provider:     provider,
			PaystackMode: mode,
			CanSimulate:  false,
		}, nil
	}

	if chargeRes.Status == "failed" {
		_, _ = s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "failed"}})
		msg := chargeRes.GatewayResponse
		if msg == "" {
			msg = chargeRes.DisplayText
		}
		if msg == "" {
			msg = "Mobile Money charge was declined."
		}
		return MoMoPromptResult{}, E(402, msg)
	}

	return MoMoPromptResult{
		Order:        order,
		Reference:    ref,
		ChargeStatus: chargeRes.Status,
		DisplayText:  chargeRes.DisplayText,
		Phone:        phone,
		Provider:     provider,
		PaystackMode: mode,
		CanSimulate:  canSim,
	}, nil
}

// SubmitOrderMoMoOTP submits a Telecel voucher / SMS OTP for an in-flight POS MoMo charge.
func (s *Service) SubmitOrderMoMoOTP(ctx context.Context, actor Actor, reference, otp string) (MoMoPromptResult, error) {
	if err := actor.Need(rbac.OrdersPayment); err != nil {
		return MoMoPromptResult{}, err
	}
	var payment model.Payment
	err := s.c("payments").FindOne(ctx, bson.M{"reference": strings.TrimSpace(reference), "restaurantId": actor.RestaurantID}).Decode(&payment)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return MoMoPromptResult{}, E(404, "We couldn't find that Mobile Money prompt.")
	}
	if err != nil {
		return MoMoPromptResult{}, err
	}
	res, err := s.Pay.SubmitChargeOTP(ctx, payment.Reference, otp)
	if err != nil {
		return MoMoPromptResult{}, E(400, err.Error())
	}
	mode := s.paystackMode()
	if res.Status == "success" {
		paidOrder, rec, cerr := s.ConfirmReference(ctx, payment.Reference, "mobile_money")
		if cerr != nil {
			return MoMoPromptResult{}, cerr
		}
		return MoMoPromptResult{
			Order:        paidOrder,
			Receipt:      rec,
			Reference:    payment.Reference,
			ChargeStatus: "success",
			DisplayText:  "Mobile Money payment confirmed.",
			Phone:        payment.MoMoPhone,
			Provider:     payment.MoMoProvider,
			PaystackMode: mode,
		}, nil
	}
	order, _ := s.ownOrder(ctx, actor, payment.OrderID)
	if res.Status == "failed" {
		_, _ = s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "failed"}})
	}
	return MoMoPromptResult{
		Order:        order,
		Reference:    payment.Reference,
		ChargeStatus: res.Status,
		DisplayText:  res.DisplayText,
		Phone:        payment.MoMoPhone,
		Provider:     payment.MoMoProvider,
		PaystackMode: mode,
		CanSimulate:  mode != "live",
	}, nil
}

// VerifyOrderMoMo checks Paystack directly for an in-flight POS MoMo charge and settles the order on success.
func (s *Service) VerifyOrderMoMo(ctx context.Context, actor Actor, reference string) (MoMoPromptResult, error) {
	if err := actor.Need(rbac.OrdersPayment); err != nil {
		return MoMoPromptResult{}, err
	}
	var payment model.Payment
	err := s.c("payments").FindOne(ctx, bson.M{"reference": strings.TrimSpace(reference), "restaurantId": actor.RestaurantID}).Decode(&payment)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return MoMoPromptResult{}, E(404, "We couldn't find that Mobile Money prompt.")
	}
	if err != nil {
		return MoMoPromptResult{}, err
	}
	order, err := s.ownOrder(ctx, actor, payment.OrderID)
	if err != nil {
		return MoMoPromptResult{}, err
	}
	mode := s.paystackMode()
	if order.PaymentStatus == model.PayPaid || payment.Status == "success" {
		var rec model.Receipt
		var recPtr *model.Receipt
		if s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec) == nil {
			recPtr = &rec
		}
		return MoMoPromptResult{
			Order:        order,
			Receipt:      recPtr,
			Reference:    payment.Reference,
			ChargeStatus: "success",
			DisplayText:  "Mobile Money payment confirmed.",
			Phone:        payment.MoMoPhone,
			Provider:     payment.MoMoProvider,
			PaystackMode: mode,
		}, nil
	}
	if s.Pay == nil || s.Pay.Mock() {
		return MoMoPromptResult{
			Order:        order,
			Reference:    payment.Reference,
			ChargeStatus: "pay_offline",
			DisplayText:  "Waiting for guest approval (mock mode — tap Simulate Approval to complete).",
			Phone:        payment.MoMoPhone,
			Provider:     payment.MoMoProvider,
			PaystackMode: mode,
			CanSimulate:  true,
		}, nil
	}
	tx, err := s.Pay.VerifyTransaction(ctx, payment.Reference)
	if err != nil {
		return MoMoPromptResult{
			Order:        order,
			Reference:    payment.Reference,
			ChargeStatus: "pending",
			DisplayText:  "Waiting for guest to approve the MoMo prompt on their phone…",
			Phone:        payment.MoMoPhone,
			Provider:     payment.MoMoProvider,
			PaystackMode: mode,
			CanSimulate:  mode != "live",
		}, nil
	}
	switch strings.ToLower(tx.Status) {
	case "success":
		if tx.Amount != payment.Amount {
			return MoMoPromptResult{}, E(409, "The payment amount doesn't match the order.")
		}
		paidOrder, rec, cerr := s.ConfirmReference(ctx, payment.Reference, "mobile_money")
		if cerr != nil {
			return MoMoPromptResult{}, cerr
		}
		return MoMoPromptResult{
			Order:        paidOrder,
			Receipt:      rec,
			Reference:    payment.Reference,
			ChargeStatus: "success",
			DisplayText:  "Mobile Money payment confirmed.",
			Phone:        payment.MoMoPhone,
			Provider:     payment.MoMoProvider,
			PaystackMode: mode,
		}, nil
	case "failed", "abandoned", "reversed":
		_, _ = s.c("payments").UpdateByID(ctx, payment.ID, bson.M{"$set": bson.M{"status": "failed"}})
		msg := tx.GatewayResponse
		if msg == "" {
			msg = "Guest declined or MoMo prompt timed out."
		}
		return MoMoPromptResult{
			Order:        order,
			Reference:    payment.Reference,
			ChargeStatus: "failed",
			DisplayText:  msg,
			Phone:        payment.MoMoPhone,
			Provider:     payment.MoMoProvider,
			PaystackMode: mode,
			CanSimulate:  mode != "live",
		}, nil
	default:
		msg := tx.GatewayResponse
		if msg == "" {
			msg = "Waiting for guest to enter their MoMo PIN…"
		}
		return MoMoPromptResult{
			Order:        order,
			Reference:    payment.Reference,
			ChargeStatus: "pay_offline",
			DisplayText:  msg,
			Phone:        payment.MoMoPhone,
			Provider:     payment.MoMoProvider,
			PaystackMode: mode,
			CanSimulate:  mode != "live",
		}, nil
	}
}

// SimulateOrderMoMo completes a pending POS MoMo prompt in mock/test mode only.
func (s *Service) SimulateOrderMoMo(ctx context.Context, actor Actor, reference string) (MoMoPromptResult, error) {
	if err := actor.Need(rbac.OrdersPayment); err != nil {
		return MoMoPromptResult{}, err
	}
	if s.paystackMode() == "live" {
		return MoMoPromptResult{}, E(403, "Simulated approval is disabled in live Paystack mode.")
	}
	var payment model.Payment
	err := s.c("payments").FindOne(ctx, bson.M{"reference": strings.TrimSpace(reference), "restaurantId": actor.RestaurantID}).Decode(&payment)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return MoMoPromptResult{}, E(404, "We couldn't find that Mobile Money prompt.")
	}
	if err != nil {
		return MoMoPromptResult{}, err
	}
	paidOrder, rec, err := s.ConfirmReference(ctx, payment.Reference, "mobile_money")
	if err != nil {
		return MoMoPromptResult{}, err
	}
	return MoMoPromptResult{
		Order:        paidOrder,
		Receipt:      rec,
		Reference:    payment.Reference,
		ChargeStatus: "success",
		DisplayText:  "Simulated Mobile Money approval complete.",
		Phone:        payment.MoMoPhone,
		Provider:     payment.MoMoProvider,
		PaystackMode: s.paystackMode(),
	}, nil
}

// SettleOrderCash converts an unpaid or awaiting-payment order to Cash Paid with optional tendered/change amounts.
func (s *Service) SettleOrderCash(ctx context.Context, actor Actor, orderID primitive.ObjectID, cashTendered int64) (model.Order, *model.Receipt, error) {
	if err := actor.Need(rbac.OrdersPayment); err != nil {
		return model.Order{}, nil, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, nil, err
	}
	if order.Status == model.OrderCancelled {
		return model.Order{}, nil, E(409, "This order was cancelled.")
	}
	if order.PaymentStatus == model.PayPaid {
		var rec model.Receipt
		if s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec) == nil {
			return order, &rec, nil
		}
		return order, nil, nil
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
	var cashChange int64
	if cashTendered > 0 {
		if cashTendered < remaining {
			return model.Order{}, nil, E(400, "Cash tendered is less than the amount due.")
		}
		cashChange = cashTendered - remaining
		_, _ = s.c("orders").UpdateByID(ctx, order.ID, bson.M{
			"$set": bson.M{"cashTendered": cashTendered, "cashChange": cashChange},
		})
	}
	ref := "cash_" + order.ID.Hex()
	err = s.c("payments").FindOne(ctx, bson.M{"reference": ref}).Err()
	if errors.Is(err, mongo.ErrNoDocuments) {
		_, err = s.c("payments").InsertOne(ctx, model.Payment{
			ID: primitive.NewObjectID(), RestaurantID: order.RestaurantID, OrderID: order.ID,
			Reference: ref, Provider: "pos", Method: "cash", Amount: remaining,
			Status: model.PayPending, CreatedAt: s.now(),
		})
		if err != nil && !mongo.IsDuplicateKeyError(err) {
			return model.Order{}, nil, err
		}
	} else if err != nil {
		return model.Order{}, nil, err
	}
	return s.ConfirmReference(ctx, ref, "cash")
}

// ReleaseOrderToOpenTab moves an awaiting-payment POS order onto the kitchen board as Pay Later / Open Tab.
func (s *Service) ReleaseOrderToOpenTab(ctx context.Context, actor Actor, orderID primitive.ObjectID) (model.Order, error) {
	if err := actor.NeedAny(rbac.OrdersServe, rbac.OrdersPayment); err != nil {
		return model.Order{}, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, err
	}
	if order.Status == model.OrderCancelled {
		return model.Order{}, E(409, "This order was cancelled.")
	}
	if order.PaymentStatus == model.PayPaid {
		return order, nil
	}
	now := s.now()
	set := bson.M{"paymentStatus": model.PayLater, "updatedAt": now}
	if order.Status == model.OrderAwaitingPayment {
		order.Status = model.OrderNew
		set["status"] = model.OrderNew
	}
	order.PaymentStatus = model.PayLater
	order.UpdatedAt = now
	if _, err := s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": set}); err != nil {
		return model.Order{}, err
	}
	if !order.TableID.IsZero() {
		_, _ = s.c("tables").UpdateByID(ctx, order.TableID, bson.M{"$set": bson.M{"status": "occupied"}})
	}
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return order, nil
}

// SendOrderReceiptPhone sends a paid order's receipt link to the guest's phone via WhatsApp (with SMS fallback) or SMS.
func (s *Service) SendOrderReceiptPhone(ctx context.Context, actor Actor, orderID primitive.ObjectID, phone, channel string) error {
	if err := actor.NeedAny(rbac.ReceiptsSend, rbac.OrdersPayment); err != nil {
		return err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return err
	}
	var rec model.Receipt
	if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID, "restaurantId": actor.RestaurantID}).Decode(&rec); err != nil {
		return E(404, "No receipt has been issued for this order yet.")
	}
	var profile *model.GuestProfile
	if !order.GuestProfileID.IsZero() {
		var p model.GuestProfile
		if s.c("guest_profiles").FindOne(ctx, bson.M{"_id": order.GuestProfileID}).Decode(&p) == nil {
			profile = &p
		}
	}
	to := strings.TrimSpace(phone)
	if to == "" {
		to = strings.TrimSpace(order.GuestPhone)
	}
	if to == "" && profile != nil {
		to = strings.TrimSpace(profile.Phone)
	}
	if to == "" {
		return E(400, "Enter a phone number to send the receipt.")
	}
	rest, err := s.restaurant(ctx, order.RestaurantID)
	if err != nil {
		return err
	}
	s.sendReceiptByPhone(ctx, rest, profile, rec, to, channel)
	return nil
}

func (s *Service) sendReceiptByPhone(ctx context.Context, rest model.Restaurant, profile *model.GuestProfile, rec model.Receipt, rawPhone, requestedChannel string) {
	phone := strings.TrimSpace(rawPhone)
	if phone == "" {
		return
	}
	if norm, err := pay.NormalizeGhanaMoMoPhone(phone); err == nil {
		phone = "+233" + norm[1:]
	}
	channel := strings.ToLower(strings.TrimSpace(requestedChannel))
	if channel != "whatsapp" && channel != "sms" {
		channel = s.preferredPhoneChannel()
	}
	link := s.Cfg.AppBaseURL + "/r/" + rec.Number
	body := "Thanks for dining at " + rec.RestaurantName + ". Your receipt " + rec.Number + " is here: " + link
	var gpID primitive.ObjectID
	if profile != nil {
		gpID = profile.ID
		if profile.UnsubToken != "" {
			body += "\n\nUnsubscribe: " + s.Cfg.AppBaseURL + "/unsubscribe/" + profile.UnsubToken
		}
	}
	_, _ = s.consumeMessageAllowance(ctx, &rest, 1, false)
	var tpl *messaging.Template
	if channel == "whatsapp" {
		tpl = &messaging.Template{
			Name:       s.Cfg.WhatsAppTplReceipt,
			Language:   s.Cfg.WhatsAppTemplateLang,
			Parameters: []string{rec.RestaurantName, rec.Number, link},
		}
	}
	_ = s.deliverRich(ctx, model.Message{
		RestaurantID:   rec.RestaurantID,
		GuestProfileID: gpID,
		Channel:        channel,
		To:             phone,
		Body:           body,
		Kind:           "receipt",
	}, tpl)
}
