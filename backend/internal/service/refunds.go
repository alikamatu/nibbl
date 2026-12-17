package service

import (
	"context"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Refunds give money back on a paid order. Card and mobile money payments
// taken through Paystack go back the same way; cash and counter payments
// are recorded as handed back by staff. The amount is reserved on the
// order first, atomically, so two people can never refund more than was paid.

// RefundInput is a refund request from the dashboard.
type RefundInput struct {
	// Amount in minor units; 0 refunds everything still refundable.
	Amount int64  `json:"amount"`
	Reason string `json:"reason"`
	// Cancel also cancels the order if it hasn't been served yet.
	Cancel bool `json:"cancel"`
}

// RefundResult is the order after a refund, with every refund on it.
type RefundResult struct {
	Order   model.Order    `json:"order"`
	Refunds []model.Refund `json:"refunds"`
	Message string         `json:"message"`
}

func paystackProvider(p string) bool { return p == "paystack" || p == "paystack_momo" }

// paidPayments are an order's successful payments with money in them.
func (s *Service) paidPayments(ctx context.Context, orderID primitive.ObjectID) ([]model.Payment, error) {
	return listAll[model.Payment](ctx, s.c("payments"),
		bson.M{"orderId": orderID, "status": "success", "amount": bson.M{"$gt": 0}},
		options.Find().SetSort(bson.D{{Key: "createdAt", Value: 1}}))
}

// refundedByPayment sums refunds per payment that haven't failed.
func (s *Service) refundedByPayment(ctx context.Context, orderID primitive.ObjectID) (map[string]int64, error) {
	refunds, err := listAll[model.Refund](ctx, s.c("refunds"), bson.M{"orderId": orderID, "status": bson.M{"$ne": model.RefundFailed}})
	if err != nil {
		return nil, err
	}
	out := map[string]int64{}
	for _, r := range refunds {
		out[r.PaymentRef] += r.Amount
	}
	return out, nil
}

// RefundOrder refunds a paid order, in full or in part.
func (s *Service) RefundOrder(ctx context.Context, actor Actor, orderID primitive.ObjectID, in RefundInput) (RefundResult, error) {
	if err := actor.Need(rbac.OrdersRefund); err != nil {
		return RefundResult{}, err
	}
	reason, ok := clip(in.Reason, 200)
	if len(reason) < 3 || !ok {
		return RefundResult{}, E(400, "Say why you're refunding (3 to 200 characters). The customer sees it.")
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return RefundResult{}, err
	}
	if order.PaymentStatus != model.PayPaid && order.PaymentStatus != model.PayPartial {
		return RefundResult{}, E(409, "Only paid orders can be refunded. Cancel unpaid ones instead.")
	}
	payments, err := s.paidPayments(ctx, order.ID)
	if err != nil {
		return RefundResult{}, err
	}
	var paid int64
	for _, p := range payments {
		paid += p.Amount
	}
	if len(payments) == 0 {
		paid = order.Total // older orders without payment records
	}
	refundable := paid - order.RefundedAmount
	amount := in.Amount
	if amount == 0 {
		amount = refundable
	}
	rest, err := s.restaurant(ctx, order.RestaurantID)
	if err != nil {
		return RefundResult{}, err
	}
	switch {
	case refundable <= 0:
		return RefundResult{}, E(409, "This order has already been refunded in full.")
	case amount < 0 || amount > refundable:
		return RefundResult{}, E(400, fmt.Sprintf("You can refund up to %s on this order.", money.Format(refundable, rest.Currency)))
	}
	me, _ := s.staffByID(ctx, actor.StaffID)
	done, err := s.issueRefund(ctx, rest, order, payments, paid, amount, reason, actor.StaffID, me.Name)
	if err != nil {
		return RefundResult{}, err
	}
	order, _ = s.ownOrder(ctx, actor, orderID)
	if in.Cancel && order.RefundedAmount >= paid {
		order = s.cancelRefundedOrder(ctx, order)
	}
	s.audit(ctx, actor, "order.refunded", "order", order.ID.Hex(), order.Number, nil,
		bson.M{"amount": amount, "reason": reason, "cancelled": order.Status == model.OrderCancelled})
	all, _ := listAll[model.Refund](ctx, s.c("refunds"), bson.M{"orderId": order.ID})
	msg := fmt.Sprintf("Refunded %s.", money.Format(amount, rest.Currency))
	for _, r := range done {
		if r.Method == "manual" {
			msg += fmt.Sprintf(" Hand %s back to the customer: it was paid in cash or at the counter.", money.Format(r.Amount, rest.Currency))
		} else if r.Status == model.RefundPending {
			msg += " Card and mobile money refunds usually reach the customer within a few days."
		}
	}
	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	return RefundResult{Order: order, Refunds: all, Message: msg}, nil
}

// issueRefund reserves amount on the order, then refunds it payment by
// payment: Paystack first (back to the card or wallet), then cash.
func (s *Service) issueRefund(ctx context.Context, rest model.Restaurant, order model.Order, payments []model.Payment, paid, amount int64, reason string, by primitive.ObjectID, byName string) ([]model.Refund, error) {
	res, err := s.c("orders").UpdateOne(ctx, bson.M{
		"_id":   order.ID,
		"$expr": bson.M{"$lte": bson.A{bson.M{"$add": bson.A{bson.M{"$ifNull": bson.A{"$refundedAmount", 0}}, amount}}, paid}},
	}, bson.M{"$inc": bson.M{"refundedAmount": amount}, "$set": bson.M{"updatedAt": s.now()}})
	if err != nil {
		return nil, err
	}
	if res.ModifiedCount == 0 {
		return nil, E(409, "Someone else refunded this order just now. Reload and check before refunding again.")
	}
	_, _ = s.c("receipts").UpdateOne(ctx, bson.M{"orderId": order.ID}, bson.M{"$inc": bson.M{"refundedAmount": amount}})

	already, err := s.refundedByPayment(ctx, order.ID)
	if err != nil {
		return nil, err
	}
	// Paystack payments first: they go back automatically.
	ordered := make([]model.Payment, 0, len(payments))
	for _, p := range payments {
		if paystackProvider(p.Provider) {
			ordered = append(ordered, p)
		}
	}
	for _, p := range payments {
		if !paystackProvider(p.Provider) {
			ordered = append(ordered, p)
		}
	}
	left := amount
	var done []model.Refund
	for _, p := range ordered {
		if left == 0 {
			break
		}
		room := p.Amount - already[p.Reference]
		if room <= 0 {
			continue
		}
		part := min(room, left)
		r, err := s.refundPayment(ctx, rest, order, p.Reference, paystackProvider(p.Provider), part, reason, by, byName)
		if err != nil {
			s.releaseRefund(ctx, order.ID, left)
			return done, err
		}
		done = append(done, r)
		left -= part
	}
	if left > 0 {
		// Older orders without payment records: recorded as handed back.
		r, err := s.refundPayment(ctx, rest, order, "", false, left, reason, by, byName)
		if err != nil {
			s.releaseRefund(ctx, order.ID, left)
			return done, err
		}
		done = append(done, r)
	}
	return done, nil
}

// refundPayment records one refund and, for Paystack payments, starts it.
func (s *Service) refundPayment(ctx context.Context, rest model.Restaurant, order model.Order, paymentRef string, viaPaystack bool, amount int64, reason string, by primitive.ObjectID, byName string) (model.Refund, error) {
	now := s.now()
	r := model.Refund{
		ID: primitive.NewObjectID(), RestaurantID: order.RestaurantID, BranchID: order.BranchID, OrderID: order.ID, OrderNumber: order.Number,
		PaymentRef: paymentRef, Amount: amount, Reason: reason, Method: "manual", Status: model.RefundProcessed,
		CreatedBy: by, CreatedByName: byName, CreatedAt: now, ProcessedAt: &now,
	}
	if viaPaystack {
		r.Method, r.Status, r.ProcessedAt = "paystack", model.RefundPending, nil
		if s.Pay == nil {
			return r, E(503, "Card refunds aren't available right now. Try again shortly.")
		}
		out, err := s.Pay.Refund(ctx, pay.RefundInput{Reference: paymentRef, Amount: amount, Currency: rest.Currency, Note: reason})
		if err != nil {
			log.Printf("refund %s: %v", paymentRef, err)
			return r, E(502, "Paystack couldn't start the refund: "+err.Error()+". Nothing was refunded.")
		}
		if out.ID != 0 {
			r.ProviderRef = fmt.Sprint(out.ID)
		}
		if out.Status == "processed" {
			r.Status, r.ProcessedAt = model.RefundProcessed, &now
		}
	}
	if _, err := s.c("refunds").InsertOne(ctx, r); err != nil {
		return r, err
	}
	return r, nil
}

// releaseRefund gives back a reservation for money that wasn't refunded.
func (s *Service) releaseRefund(ctx context.Context, orderID primitive.ObjectID, amount int64) {
	_, _ = s.c("orders").UpdateByID(ctx, orderID, bson.M{"$inc": bson.M{"refundedAmount": -amount}})
	_, _ = s.c("receipts").UpdateOne(ctx, bson.M{"orderId": orderID}, bson.M{"$inc": bson.M{"refundedAmount": -amount}})
}

// cancelRefundedOrder cancels a fully refunded order that hasn't been served.
func (s *Service) cancelRefundedOrder(ctx context.Context, order model.Order) model.Order {
	if order.Status == model.OrderServed || order.Status == model.OrderCancelled {
		return order
	}
	now := s.now()
	res, err := s.c("orders").UpdateOne(ctx, bson.M{"_id": order.ID, "status": order.Status},
		bson.M{"$set": bson.M{"status": model.OrderCancelled, "updatedAt": now}})
	if err != nil || res.ModifiedCount == 0 {
		return order
	}
	s.restoreOrderStock(ctx, order.RestaurantID, order.Lines)
	order.Status, order.UpdatedAt = model.OrderCancelled, now
	return order
}

// ListRefunds returns an order's refunds.
func (s *Service) ListRefunds(ctx context.Context, actor Actor, orderID primitive.ObjectID) ([]model.Refund, error) {
	if err := actor.Need(rbac.OrdersView); err != nil {
		return nil, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return nil, err
	}
	return listAll[model.Refund](ctx, s.c("refunds"), bson.M{"orderId": order.ID})
}

// refundLatePayment gives back a payment that arrived after its order was
// cancelled (for example, an unpaid online order that expired).
func (s *Service) refundLatePayment(ctx context.Context, order model.Order, payment model.Payment) {
	if !paystackProvider(payment.Provider) || payment.Amount <= 0 {
		return
	}
	n, _ := s.c("refunds").CountDocuments(ctx, bson.M{"paymentRef": payment.Reference, "status": bson.M{"$ne": model.RefundFailed}})
	if n > 0 {
		return // already refunding
	}
	rest, err := s.restaurant(ctx, order.RestaurantID)
	if err != nil {
		return
	}
	_, _ = s.c("orders").UpdateByID(ctx, order.ID, bson.M{"$inc": bson.M{"refundedAmount": payment.Amount}})
	if _, err := s.refundPayment(ctx, rest, order, payment.Reference, true, payment.Amount,
		"Paid after the order was cancelled", primitive.NilObjectID, "Nibbl"); err != nil {
		s.releaseRefund(ctx, order.ID, payment.Amount)
		log.Printf("late payment refund %s: %v", payment.Reference, err)
	}
}

// ApplyRefundEvent finishes a Paystack refund from its webhook.
func (s *Service) ApplyRefundEvent(ctx context.Context, event, transactionRef string, amount int64) error {
	status := model.RefundProcessed
	switch event {
	case "refund.processed":
	case "refund.failed":
		status = model.RefundFailed
	default:
		return nil // refund.pending and others need nothing
	}
	var r model.Refund
	err := s.c("refunds").FindOneAndUpdate(ctx,
		bson.M{"paymentRef": transactionRef, "amount": amount, "status": model.RefundPending},
		bson.M{"$set": bson.M{"status": status, "processedAt": s.now()}},
		options.FindOneAndUpdate().SetSort(bson.D{{Key: "createdAt", Value: 1}}),
	).Decode(&r)
	if err != nil {
		return nil // unknown or already applied: nothing to do
	}
	if status == model.RefundFailed {
		// The money didn't go back, so it no longer counts as refunded.
		s.releaseRefund(ctx, r.OrderID, r.Amount)
		log.Printf("refund failed: order %s, %d", r.OrderNumber, r.Amount)
	}
	return nil
}

// refundEventData is the part of a Paystack refund webhook we use.
type refundEventData struct {
	TransactionReference string `json:"transaction_reference"`
	Amount               int64  `json:"amount"`
	Status               string `json:"status"`
}

func refundEvent(event string) bool { return strings.HasPrefix(event, "refund.") }

// RefundTotals is money given back in a period, counted when it was
// refunded (not when the order was placed), so a period's figures don't
// change later when an older order is refunded.
type RefundTotals struct {
	Amount int64 `json:"amount"`
	Count  int   `json:"count"`
}

// refundsIn totals refunds issued in [from, to) that haven't failed.
func (s *Service) refundsIn(ctx context.Context, restID, branchID primitive.ObjectID, from, to time.Time) (RefundTotals, error) {
	match := bson.M{"restaurantId": restID, "status": bson.M{"$ne": model.RefundFailed}, "createdAt": bson.M{"$gte": from, "$lt": to}}
	if !branchID.IsZero() {
		match["branchId"] = branchID
	}
	cur, err := s.c("refunds").Aggregate(ctx, mongo.Pipeline{
		{{Key: "$match", Value: match}},
		{{Key: "$group", Value: bson.M{"_id": nil, "amount": bson.M{"$sum": "$amount"}, "count": bson.M{"$sum": 1}}}},
	})
	if err != nil {
		return RefundTotals{}, err
	}
	defer cur.Close(ctx)
	var out RefundTotals
	if cur.Next(ctx) {
		if err := cur.Decode(&out); err != nil {
			return RefundTotals{}, err
		}
	}
	return out, cur.Err()
}
