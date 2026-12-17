package service

import (
	"context"
	"crypto/subtle"
	"fmt"
	"net/url"
	"strings"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Following, paying for and expiring online orders.

func (s *Service) onlineView(rest model.Restaurant, order model.Order, br StoreBranch) OnlineOrder {
	order.Normalize()
	out := OnlineOrder{Order: order, Branch: br}
	out.Restaurant.Name, out.Restaurant.Slug, out.Restaurant.Currency = rest.Name, rest.Slug, rest.Currency
	out.Restaurant.LogoURL, out.Restaurant.Phone = rest.LogoURL, firstNonBlank(br.Phone, rest.Phone)
	out.Branch.Slots = nil
	return out
}

// onlineOrder loads an online order its customer holds the key for. A wrong
// key looks the same as a missing order.
func (s *Service) onlineOrder(ctx context.Context, slug string, orderID primitive.ObjectID, key string) (model.Restaurant, model.Order, error) {
	var rest model.Restaurant
	var order model.Order
	gone := E(404, "We couldn't find that order. Use the link from your confirmation.")
	slug = strings.ToLower(strings.TrimSpace(slug))
	if err := s.c("restaurants").FindOne(ctx, bson.M{"slug": slug}).Decode(&rest); err != nil {
		return rest, order, gone
	}
	if err := s.c("orders").FindOne(ctx, bson.M{"_id": orderID, "restaurantId": rest.ID, "channel": "online"}).Decode(&order); err != nil {
		return rest, order, gone
	}
	if order.AccessHash == "" || subtle.ConstantTimeCompare([]byte(order.AccessHash), []byte(resetHash(strings.TrimSpace(key)))) != 1 {
		return rest, order, gone
	}
	rest.Normalize()
	return rest, order, nil
}

// TrackOnlineOrder is the customer's order page.
func (s *Service) TrackOnlineOrder(ctx context.Context, slug string, orderID primitive.ObjectID, key string) (OnlineOrder, error) {
	rest, order, err := s.onlineOrder(ctx, slug, orderID, key)
	if err != nil {
		return OnlineOrder{}, err
	}
	var br model.Branch
	_ = s.c("branches").FindOne(ctx, bson.M{"_id": order.BranchID, "restaurantId": rest.ID}).Decode(&br)
	out := s.onlineView(rest, order, StoreBranch{
		ID: br.ID.Hex(), Name: br.Name, Address: br.Address, Landmark: br.Landmark,
		Phone: firstNonBlank(br.Phone, rest.Phone), MapsURL: firstNonBlank(br.MapsURL, rest.MapsURL),
	})
	if order.PaymentStatus == model.PayPaid {
		var rec model.Receipt
		if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": order.ID}).Decode(&rec); err == nil {
			out.ReceiptRef = receiptRef(rec)
		}
	}
	return out, nil
}

// PayOnlineOrder starts card or mobile money payment for an online order.
// Online orders are always paid before the kitchen sees them.
func (s *Service) PayOnlineOrder(ctx context.Context, slug string, orderID primitive.ObjectID, key, channel, email string) (PayStart, error) {
	rest, order, err := s.onlineOrder(ctx, slug, orderID, key)
	if err != nil {
		return PayStart{}, err
	}
	order.Normalize()
	switch {
	case order.PaymentStatus == model.PayPaid:
		return PayStart{Order: order}, nil
	case order.Status == model.OrderCancelled:
		return PayStart{}, E(409, "This order was cancelled because it wasn't paid in time. Start a new order.")
	}
	if channel != "mobile_money" {
		channel = "card"
	}
	if email == "" && order.Fulfilment != nil {
		email = order.Fulfilment.Email
	}
	track := fmt.Sprintf("/order/%s/track/%s?key=%s", url.PathEscape(rest.Slug), order.ID.Hex(), url.QueryEscape(key))
	callback := s.Cfg.AppBaseURL + strings.ReplaceAll(track, "%", "%%") + "&reference=%s"
	return s.beginPayment(ctx, rest, order, channel, "", email, callback, track)
}

// ExpireUnpaidOnlineOrders cancels online orders nobody paid for, so their
// stock and coupons go back. A payment still in progress is checked first.
func (s *Service) ExpireUnpaidOnlineOrders(ctx context.Context) {
	cur, err := s.c("orders").Find(ctx, bson.M{
		"channel": "online", "status": model.OrderAwaitingPayment,
		"createdAt": bson.M{"$lt": s.now().Add(-unpaidOnlineExpiry)},
	}, options.Find().SetLimit(100))
	if err != nil {
		return
	}
	var stale []model.Order
	_ = cur.All(ctx, &stale)
	for _, o := range stale {
		if s.settleIfPaid(ctx, o) {
			continue
		}
		if _, err := s.cancelOrder(ctx, o); err != nil {
			continue
		}
	}
}

// settleIfPaid asks Paystack about a pending payment before an order is
// given up on, so a payment that did go through is never cancelled.
func (s *Service) settleIfPaid(ctx context.Context, o model.Order) bool {
	if s.Pay == nil || s.Pay.Mock() {
		return false
	}
	cur, err := s.c("payments").Find(ctx, bson.M{"orderId": o.ID, "status": model.PayPending, "provider": "paystack"})
	if err != nil {
		return false
	}
	var pays []model.Payment
	_ = cur.All(ctx, &pays)
	for _, p := range pays {
		tx, err := s.Pay.VerifyTransaction(ctx, p.Reference)
		if err == nil && tx.Status == "success" && tx.Amount == p.Amount {
			if _, _, err := s.ConfirmReference(ctx, p.Reference, ""); err == nil {
				return true
			}
		}
	}
	return false
}
