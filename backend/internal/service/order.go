package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func cleanTip(tip, subtotal int64) (int64, error) {
	if tip < 0 {
		return 0, E(400, "Tip cannot be negative.")
	}
	maxTip := subtotal*5 + 500000
	if maxTip < 500000 {
		maxTip = 500000
	}
	if tip > maxTip {
		return 0, E(400, "That tip amount looks too high. Double-check the number.")
	}
	return tip, nil
}

func (s *Service) PlaceOrder(ctx context.Context, token, couponCode string, guestID primitive.ObjectID) (model.Order, error) {
	return s.PlaceOrderWithTip(ctx, token, couponCode, guestID, 0)
}

func (s *Service) PlaceOrderWithTip(ctx context.Context, token, couponCode string, guestID primitive.ObjectID, tip int64) (model.Order, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.Order{}, err
	}
	if tc.Branch.Paused {
		return model.Order{}, E(409, tc.Branch.Name+" isn't taking table orders right now.")
	}
	s.MaybeResetDailyStock(ctx, &tc.Restaurant)
	cart, err := s.cartFor(ctx, tc)
	if err != nil {
		return model.Order{}, err
	}
	if len(cart.Lines) == 0 {
		return model.Order{}, E(400, "Your order is empty. Add something from the menu.")
	}
	lines := make([]model.OrderLine, 0, len(cart.Lines))
	var subtotal int64
	qtyByItem := map[primitive.ObjectID]int{}
	for _, ln := range cart.Lines {
		qtyByItem[ln.ItemID] += ln.Qty
	}
	validated := map[primitive.ObjectID]bool{}
	for _, ln := range cart.Lines {
		item, err := s.loadItem(ctx, tc.Restaurant.ID, ln.ItemID)
		if err != nil {
			return model.Order{}, err
		}
		if !validated[item.ID] {
			if err := s.validateItemAvailableNow(ctx, tc.Restaurant, item, qtyByItem[item.ID]); err != nil {
				return model.Order{}, err
			}
			validated[item.ID] = true
		}
		picks := make([]ModPick, 0, len(ln.Modifiers))
		for _, m := range ln.Modifiers {
			picks = append(picks, ModPick{GroupID: m.GroupID, OptionID: m.OptionID})
		}
		re, err := s.priceLine(item, ln.Qty, picks, ln.Notes)
		if err != nil {
			return model.Order{}, err
		}
		re.ID = ln.ID
		lines = append(lines, re)
		subtotal += re.LineTotal
	}
	tip, err = cleanTip(tip, subtotal)
	if err != nil {
		return model.Order{}, err
	}
	var code *model.CouponCode
	discount := int64(0)
	if strings.TrimSpace(couponCode) != "" {
		code, discount, err = s.quoteCouponWithGuest(ctx, tc.Restaurant, subtotal, couponCode, guestID)
		if err != nil {
			return model.Order{}, err
		}
	}
	totals := money.Compute(subtotal, discount, tc.Restaurant.ServiceChargeBps, tc.Restaurant.TaxBps)
	guestName := ""
	if !guestID.IsZero() {
		var p model.GuestProfile
		err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": guestID, "restaurantId": tc.Restaurant.ID}).Decode(&p)
		if err == nil {
			guestName = p.Name
		} else {
			guestID = primitive.NilObjectID
		}
	}
	order := model.Order{
		ID:             primitive.NewObjectID(),
		RestaurantID:   tc.Restaurant.ID,
		BranchID:       tc.Branch.ID,
		TableID:        tc.Table.ID,
		TableLabel:     tc.Table.Label,
		GuestProfileID: guestID,
		GuestName:      guestName,
		Lines:          lines,
		Status:         model.OrderAwaitingPayment,
		PaymentStatus:  model.PayUnpaid,
		Subtotal:       totals.Subtotal,
		Discount:       totals.Discount,
		ServiceCharge:  totals.Service,
		Tax:            totals.Tax,
		Tip:            tip,
		Total:          totals.Total + tip,
		Splits:         []model.Split{},
		CreatedAt:      s.now(),
		UpdatedAt:      s.now(),
	}
	if code != nil {
		order.CouponCode = code.Code
		order.CouponCodeID = code.ID
		order.CouponLabel = code.Offer
	}
	if err := s.deductOrderStock(ctx, tc.Restaurant.ID, lines); err != nil {
		return model.Order{}, err
	}
	err = s.tx(ctx, func(ctx mongo.SessionContext) error {
		num, err := s.nextNumber(ctx, tc.Restaurant.ID, "ORD")
		if err != nil {
			return err
		}
		order.Number = num
		if err := s.claimCoupon(ctx, code, order.ID); err != nil {
			return err
		}
		if _, err := s.c("orders").InsertOne(ctx, order); err != nil {
			return err
		}
		_, err = s.c("carts").UpdateByID(ctx, cart.ID, bson.M{"$set": bson.M{"lines": []model.OrderLine{}, "updatedAt": s.now()}})
		return err
	})
	if err != nil {
		s.restoreOrderStock(ctx, tc.Restaurant.ID, lines)
		return model.Order{}, err
	}
	cart.Lines = []model.OrderLine{}
	s.emit(tc.Restaurant.ID, tc.Table.ID, "cart.updated", cart)
	order.Normalize()
	return order, nil
}

// claimCoupon reserves a coupon code for an order inside the order's
// transaction: one-time codes are held for it, shared codes count a use.
func (s *Service) claimCoupon(ctx mongo.SessionContext, code *model.CouponCode, orderID primitive.ObjectID) error {
	if code == nil {
		return nil
	}
	if code.OneTime {
		res, err := s.c("coupon_codes").UpdateOne(ctx,
			bson.M{"_id": code.ID, "status": model.CouponIssued},
			bson.M{"$set": bson.M{"status": model.CouponReserved, "reservedOrderId": orderID}},
		)
		if err != nil {
			return err
		}
		if res.ModifiedCount == 0 {
			return E(409, "This coupon has already been used.")
		}
		return nil
	}
	filter := bson.M{"_id": code.ID, "status": model.CouponIssued}
	if code.MaxUses > 0 {
		filter["usedCount"] = bson.M{"$lt": code.MaxUses}
	}
	res, err := s.c("coupon_codes").UpdateOne(ctx, filter, bson.M{"$inc": bson.M{"usedCount": 1}})
	if err != nil {
		return err
	}
	if res.ModifiedCount == 0 {
		return E(409, "This promo code has reached its usage limit.")
	}
	if !code.CouponID.IsZero() {
		_, _ = s.c("coupons").UpdateByID(ctx, code.CouponID, bson.M{"$inc": bson.M{"usedCount": 1}})
	}
	return nil
}

// SetOrderTip updates the tip on an unpaid order before checkout starts.
func (s *Service) SetOrderTip(ctx context.Context, token string, orderID primitive.ObjectID, tip int64) (model.Order, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.Order{}, err
	}
	var order model.Order
	err = s.c("orders").FindOne(ctx, bson.M{"_id": orderID, "restaurantId": tc.Restaurant.ID, "tableId": tc.Table.ID}).Decode(&order)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return model.Order{}, E(404, "We couldn't find that order.")
	}
	if err != nil {
		return model.Order{}, err
	}
	order.Normalize()
	if order.PaymentStatus == model.PayPaid || order.PaymentStatus == model.PayPartial {
		return model.Order{}, E(409, "Tip can't be changed once payment has been made.")
	}
	if order.Status == model.OrderCancelled {
		return model.Order{}, E(409, "This order was cancelled.")
	}
	for _, sp := range order.Splits {
		if sp.Status == model.PayPaid {
			return model.Order{}, E(409, "Tip can't be changed after a split share is paid.")
		}
	}
	tip, err = cleanTip(tip, order.Subtotal)
	if err != nil {
		return model.Order{}, err
	}
	net := order.Subtotal - order.Discount
	if net < 0 {
		net = 0
	}
	baseTotal := net + order.ServiceCharge + order.Tax
	order.Tip = tip
	order.Total = baseTotal + tip
	order.UpdatedAt = s.now()
	set := bson.M{"tip": order.Tip, "total": order.Total, "updatedAt": order.UpdatedAt}
	if len(order.Splits) >= 2 {
		parts := money.EqualSplits(order.Total, len(order.Splits))
		for i := range order.Splits {
			order.Splits[i].Amount = parts[i]
		}
		set["splits"] = order.Splits
	}
	if _, err := s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": set}); err != nil {
		return model.Order{}, err
	}
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return order, nil
}

func (s *Service) SplitEqual(ctx context.Context, token string, orderID primitive.ObjectID, people int) (model.Order, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.Order{}, err
	}
	if people < 2 || people > 12 {
		return model.Order{}, E(400, "Split the bill between 2 and 12 people.")
	}
	var order model.Order
	err = s.c("orders").FindOne(ctx, bson.M{"_id": orderID, "restaurantId": tc.Restaurant.ID, "tableId": tc.Table.ID}).Decode(&order)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return model.Order{}, E(404, "We couldn't find that order.")
	}
	if err != nil {
		return model.Order{}, err
	}
	if order.PaymentStatus == model.PayPaid {
		return model.Order{}, E(409, "This order is already paid.")
	}
	parts := money.EqualSplits(order.Total, people)
	splits := make([]model.Split, len(parts))
	for i, amount := range parts {
		splits[i] = model.Split{
			ID:     primitive.NewObjectID().Hex(),
			Label:  "Share " + string(rune('1'+i)),
			Amount: amount,
			Status: model.PayUnpaid,
		}
	}
	// labels above break past 9; use numbers
	for i := range splits {
		splits[i].Label = "Share " + itoa(i+1)
	}
	order.Splits = splits
	order.UpdatedAt = s.now()
	_, err = s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": bson.M{"splits": splits, "updatedAt": order.UpdatedAt}})
	order.Normalize()
	return order, err
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [8]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}

func (s *Service) SetOrderStatus(ctx context.Context, actor Actor, orderID primitive.ObjectID, status string) (model.Order, error) {
	switch status {
	case model.OrderPreparing, model.OrderReady:
		if err := actor.Need(rbac.OrdersPrepare); err != nil {
			return model.Order{}, err
		}
	case model.OrderServed:
		if err := actor.Need(rbac.OrdersServe); err != nil {
			return model.Order{}, err
		}
	case model.OrderCancelled:
		if err := actor.Need(rbac.OrdersCancel); err != nil {
			return model.Order{}, err
		}
	default:
		return model.Order{}, E(400, "That status isn't one we use.")
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, err
	}
	if status == model.OrderCancelled {
		return s.cancelOrder(ctx, order)
	}
	allowed := map[string]string{
		model.OrderNew:       model.OrderPreparing,
		model.OrderPreparing: model.OrderReady,
		model.OrderReady:     model.OrderServed,
	}
	if allowed[order.Status] != status {
		return model.Order{}, E(409, "Move the order one step at a time.")
	}
	if status == model.OrderServed && order.OrderType() == model.OrderTypeDelivery {
		return model.Order{}, E(409, "Delivery orders are finished by the rider. Send it out from Deliveries.")
	}
	now := s.now()
	order.Status = status
	order.UpdatedAt = now
	set := bson.M{"status": status, "updatedAt": now}
	if status == model.OrderServed && order.Fulfilment != nil {
		// A pickup order is served when the customer collects it.
		order.Fulfilment.CompletedAt = &now
		set["fulfilment.completedAt"] = now
	}
	if status == model.OrderPreparing && order.AcceptedAt == nil {
		order.AcceptedAt = &now
		set["acceptedAt"] = now
	}
	if status == model.OrderReady {
		order.ReadyAt = &now
		set["readyAt"] = now
	}
	_, err = s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": set})
	if err != nil {
		return model.Order{}, err
	}
	if status == model.OrderReady {
		s.notifyOrderReady(ctx, order)
	}
	if status == model.OrderServed {
		s.refreshTableOccupancy(ctx, order.RestaurantID, order.TableID)
	}
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return order, nil
}

// ToggleOrderLineDone checks or unchecks an individual item on a kitchen ticket.
func (s *Service) ToggleOrderLineDone(ctx context.Context, actor Actor, orderID primitive.ObjectID, lineID string, done bool) (model.Order, error) {
	if err := actor.Need(rbac.OrdersPrepare); err != nil {
		return model.Order{}, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, err
	}
	if order.Status == model.OrderCancelled || order.Status == model.OrderServed {
		return model.Order{}, E(409, "This order is already closed.")
	}
	now := s.now()
	found := false
	for i := range order.Lines {
		if order.Lines[i].ID == lineID {
			order.Lines[i].Done = done
			if done {
				t := now
				order.Lines[i].DoneAt = &t
			} else {
				order.Lines[i].DoneAt = nil
			}
			found = true
			break
		}
	}
	if !found {
		return model.Order{}, E(404, "We couldn't find that item on the ticket.")
	}
	order.UpdatedAt = now
	_, err = s.c("orders").UpdateByID(ctx, order.ID, bson.M{
		"$set": bson.M{"lines": order.Lines, "updatedAt": now},
	})
	if err != nil {
		return model.Order{}, err
	}
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return order, nil
}

// RecallOrder moves a ticket one step back (ready -> preparing, preparing -> new) for kitchen corrections.
func (s *Service) RecallOrder(ctx context.Context, actor Actor, orderID primitive.ObjectID) (model.Order, error) {
	if err := actor.Need(rbac.OrdersPrepare); err != nil {
		return model.Order{}, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, err
	}
	prev := map[string]string{
		model.OrderReady:     model.OrderPreparing,
		model.OrderPreparing: model.OrderNew,
	}
	target, ok := prev[order.Status]
	if !ok {
		return model.Order{}, E(409, "Only preparing or ready tickets can be recalled.")
	}
	now := s.now()
	order.Status = target
	order.UpdatedAt = now
	upd := bson.M{"$set": bson.M{"status": target, "updatedAt": now}}
	if target == model.OrderPreparing {
		order.ReadyAt = nil
		upd["$unset"] = bson.M{"readyAt": ""}
	}
	if _, err := s.c("orders").UpdateByID(ctx, order.ID, upd); err != nil {
		return model.Order{}, err
	}
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return order, nil
}

// MarkOrderPrinted records that a kitchen ticket was sent to an 80mm thermal printer.
func (s *Service) MarkOrderPrinted(ctx context.Context, actor Actor, orderID primitive.ObjectID) (model.Order, error) {
	if err := actor.NeedAny(rbac.OrdersPrepare, rbac.OrdersView); err != nil {
		return model.Order{}, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, err
	}
	now := s.now()
	order.KitchenPrintedAt = &now
	order.KitchenPrintCount++
	order.UpdatedAt = now
	_, err = s.c("orders").UpdateByID(ctx, order.ID, bson.M{
		"$set": bson.M{"kitchenPrintedAt": now, "updatedAt": now},
		"$inc": bson.M{"kitchenPrintCount": 1},
	})
	if err != nil {
		return model.Order{}, err
	}
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return order, nil
}

// OrderReceiptSnapshot returns the paid receipt for an order, or a formatted bill snapshot if not yet paid.
func (s *Service) OrderReceiptSnapshot(ctx context.Context, actor Actor, orderID primitive.ObjectID) (model.Receipt, error) {
	if err := actor.NeedAny(rbac.OrdersView, rbac.ReceiptsView); err != nil {
		return model.Receipt{}, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Receipt{}, err
	}
	var rec model.Receipt
	if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID, "restaurantId": actor.RestaurantID}).Decode(&rec); err == nil {
		return rec, nil
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Receipt{}, err
	}
	recAddr := rest.Address
	recPhone := rest.Phone
	recEmail := rest.ContactEmail
	recBranchName := ""
	if !order.BranchID.IsZero() {
		var br model.Branch
		if s.c("branches").FindOne(ctx, bson.M{"_id": order.BranchID, "restaurantId": actor.RestaurantID}).Decode(&br) == nil {
			recBranchName = br.Name
			if strings.TrimSpace(br.Address) != "" {
				recAddr = br.Address
			}
			if strings.TrimSpace(br.Phone) != "" {
				recPhone = br.Phone
			}
			if strings.TrimSpace(br.Email) != "" {
				recEmail = br.Email
			}
		}
	}
	return model.Receipt{
		ID:             order.ID,
		RestaurantID:   rest.ID,
		BranchID:       order.BranchID,
		OrderID:        order.ID,
		Number:         order.Number,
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
		PaymentMethod:  order.PaymentMethod,
		CashTendered:   order.CashTendered,
		CashChange:     order.CashChange,
		Currency:       rest.Currency,
		CreatedAt:      order.CreatedAt,
		RestaurantName: rest.Name,
		BranchName:     recBranchName,
		Address:        recAddr,
		Phone:          recPhone,
		ContactEmail:   recEmail,
		Website:        rest.Website,
		LogoURL:        rest.LogoURL,
	}, nil
}

type KitchenSettingsInput struct {
	WarnMin int `json:"kitchenWarnMin"`
	LateMin int `json:"kitchenLateMin"`
}

func (s *Service) UpdateKitchenSettings(ctx context.Context, actor Actor, in KitchenSettingsInput) (KitchenSettingsInput, error) {
	if err := actor.NeedAny(rbac.SettingsUpdate, rbac.OrdersPrepare); err != nil {
		return KitchenSettingsInput{}, err
	}
	if in.WarnMin < 1 || in.WarnMin > 120 {
		return KitchenSettingsInput{}, E(400, "Warning timer must be between 1 and 120 minutes.")
	}
	if in.LateMin <= in.WarnMin || in.LateMin > 180 {
		return KitchenSettingsInput{}, E(400, "Late timer must be greater than the warning timer (max 180 minutes).")
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, actor.RestaurantID, bson.M{
		"$set": bson.M{
			"kitchenWarnMin": in.WarnMin,
			"kitchenLateMin": in.LateMin,
		},
	}); err != nil {
		return KitchenSettingsInput{}, err
	}
	s.invalidateRestaurant(ctx, actor.RestaurantID)
	return in, nil
}

func (s *Service) cancelOrder(ctx context.Context, order model.Order) (model.Order, error) {
	if order.PaymentStatus == model.PayPaid {
		return model.Order{}, E(409, "This order is already paid.")
	}
	now := s.now()
	err := s.tx(ctx, func(ctx mongo.SessionContext) error {
		if !order.CouponCodeID.IsZero() {
			var cc model.CouponCode
			if err := s.c("coupon_codes").FindOne(ctx, bson.M{"_id": order.CouponCodeID}).Decode(&cc); err == nil {
				if cc.OneTime {
					_, err := s.c("coupon_codes").UpdateOne(ctx,
						bson.M{"_id": order.CouponCodeID, "status": model.CouponReserved, "reservedOrderId": order.ID},
						bson.M{"$set": bson.M{"status": model.CouponIssued}, "$unset": bson.M{"reservedOrderId": ""}},
					)
					if err != nil {
						return err
					}
				} else {
					_, _ = s.c("coupon_codes").UpdateOne(ctx,
						bson.M{"_id": order.CouponCodeID, "usedCount": bson.M{"$gt": 0}},
						bson.M{"$inc": bson.M{"usedCount": -1}},
					)
					if !cc.CouponID.IsZero() {
						_, _ = s.c("coupons").UpdateOne(ctx,
							bson.M{"_id": cc.CouponID, "usedCount": bson.M{"$gt": 0}},
							bson.M{"$inc": bson.M{"usedCount": -1}},
						)
					}
				}
			}
		}
		_, err := s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$set": bson.M{"status": model.OrderCancelled, "updatedAt": now}})
		return err
	})
	if err != nil {
		return model.Order{}, err
	}
	order.Status = model.OrderCancelled
	order.UpdatedAt = now
	s.restoreOrderStock(ctx, order.RestaurantID, order.Lines)
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return order, nil
}

func (s *Service) ListOrders(ctx context.Context, actor Actor, branchID primitive.ObjectID) ([]model.Order, error) {
	return s.ListOrdersFiltered(ctx, actor, branchID, time.Time{}, time.Time{}, "")
}

func (s *Service) ListOrdersFiltered(ctx context.Context, actor Actor, branchID primitive.ObjectID, from, to time.Time, channel string) ([]model.Order, error) {
	if err := actor.Need(rbac.OrdersView); err != nil {
		return nil, err
	}
	filter := bson.M{
		"restaurantId": actor.RestaurantID,
	}
	if from.IsZero() && to.IsZero() {
		filter["$or"] = []bson.M{
			{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady, model.OrderOutForDelivery}}},
			{"status": model.OrderServed, "updatedAt": bson.M{"$gte": s.now().Add(-18 * time.Hour)}},
		}
	} else {
		rng := bson.M{}
		if !from.IsZero() {
			rng["$gte"] = from
		}
		if !to.IsZero() {
			rng["$lt"] = to
		}
		// Include orders created in the selected range, plus still-active unserved orders when range covers today.
		if to.IsZero() || !to.Before(s.now().Add(-time.Hour)) {
			filter["$or"] = []bson.M{
				{"createdAt": rng},
				{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady, model.OrderOutForDelivery}}},
			}
		} else {
			filter["createdAt"] = rng
		}
	}
	if b := actor.Branch(branchID); !b.IsZero() {
		filter["branchId"] = b
	}
	ch := strings.ToLower(strings.TrimSpace(channel))
	if ch != "" && ch != "all" {
		if ch == "qr" {
			filter["channel"] = bson.M{"$in": []any{"", "qr", nil}}
		} else {
			filter["channel"] = ch
		}
	}
	cur, err := s.c("orders").Find(ctx, filter, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(250))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	out := []model.Order{}
	for cur.Next(ctx) {
		var o model.Order
		if err := cur.Decode(&o); err != nil {
			return nil, err
		}
		o.Normalize()
		out = append(out, o)
	}
	if err := cur.Err(); err != nil {
		return nil, err
	}
	s.backfillOrderPhotos(ctx, actor.RestaurantID, out)
	return out, nil
}

// backfillOrderPhotos fills PhotoURL on older/seeded order lines that were saved
// before line-level photos existed, using the cached menu catalog first.
func (s *Service) backfillOrderPhotos(ctx context.Context, restID primitive.ObjectID, orders []model.Order) {
	need := map[primitive.ObjectID]bool{}
	for _, o := range orders {
		for _, ln := range o.Lines {
			if ln.PhotoURL == "" && !ln.ItemID.IsZero() {
				need[ln.ItemID] = true
			}
		}
	}
	if len(need) == 0 {
		return
	}
	byID := map[primitive.ObjectID]model.Item{}
	if _, items, err := s.menuCatalog(ctx, restID); err == nil {
		for _, it := range items {
			if need[it.ID] {
				byID[it.ID] = it
			}
		}
	}
	var missing []primitive.ObjectID
	for id := range need {
		if _, ok := byID[id]; !ok {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		if cur, err := s.c("items").Find(ctx, bson.M{"_id": bson.M{"$in": missing}, "restaurantId": restID}); err == nil {
			defer cur.Close(ctx)
			for cur.Next(ctx) {
				var it model.Item
				if cur.Decode(&it) == nil {
					it.Normalize()
					byID[it.ID] = it
				}
			}
		}
	}
	applyOrderLinePhotos(orders, byID)
}

func applyOrderLinePhotos(orders []model.Order, byID map[primitive.ObjectID]model.Item) {
	for oi := range orders {
		for li := range orders[oi].Lines {
			ln := &orders[oi].Lines[li]
			if ln.PhotoURL != "" {
				continue
			}
			it, ok := byID[ln.ItemID]
			if !ok {
				continue
			}
			// Prefer a selected modifier/flavor photo if present.
			for _, m := range ln.Modifiers {
				if u := optionPhotoURL(it, m.GroupID, m.OptionID); u != "" {
					ln.PhotoURL = u
					break
				}
			}
			if ln.PhotoURL == "" {
				ln.PhotoURL = it.PhotoURL
			}
		}
	}
}

func optionPhotoURL(it model.Item, groupID, optionID string) string {
	for _, g := range it.Modifiers {
		if g.ID != groupID {
			continue
		}
		for _, o := range g.Options {
			if o.ID == optionID {
				return o.PhotoURL
			}
		}
	}
	return ""
}

func (s *Service) GuestOrder(ctx context.Context, token string, orderID primitive.ObjectID) (model.Order, *model.Receipt, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.Order{}, nil, err
	}
	var order model.Order
	err = s.c("orders").FindOne(ctx, bson.M{"_id": orderID, "restaurantId": tc.Restaurant.ID, "tableId": tc.Table.ID}).Decode(&order)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return model.Order{}, nil, E(404, "We couldn't find that order.")
	}
	if err != nil {
		return model.Order{}, nil, err
	}
	order.Normalize()
	var rec model.Receipt
	err = s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec)
	if err != nil {
		return order, nil, nil
	}
	return order, &rec, nil
}
