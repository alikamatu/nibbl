package service

import (
	"context"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/geo"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// Two branches in Accra about 7 km apart.
var (
	osuPt     = model.GeoPoint{Lat: 5.5560, Lng: -0.1820}
	legonPt   = model.GeoPoint{Lat: 5.6370, Lng: -0.1650}
	nearOsu   = model.GeoPoint{Lat: 5.5600, Lng: -0.1850} // ~0.5 km from Osu
	nearLegon = model.GeoPoint{Lat: 5.6400, Lng: -0.1600} // ~0.6 km from Legon
	kumasi    = model.GeoPoint{Lat: 6.6885, Lng: -1.6244}
)

// onlineWorld switches online ordering on with pickup and delivery, and
// gives the boot branch (Osu) a second branch (Legon). Both deliver to 5 km.
func onlineWorld(t *testing.T, plan string) (*Service, world, model.Branch) {
	t.Helper()
	s := newSvc(t)
	w := s.boot(t, plan)
	ctx := context.Background()
	bands := model.BranchDelivery{Enabled: true, Bands: []model.FeeBand{
		{UpToKm: 2, Fee: 1000}, {UpToKm: 5, Fee: 1800, MinOrder: 1500, EtaMinutes: 30},
	}}
	if _, err := s.c("branches").UpdateByID(ctx, w.branch.ID, bson.M{"$set": bson.M{"location": osuPt, "delivery": bands, "isPrimary": true}}); err != nil {
		t.Fatal(err)
	}
	legon := model.Branch{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Legon", Address: "Legon Rd",
		Location: &legonPt, Delivery: bands, CreatedAt: s.now()}
	if _, err := s.c("branches").InsertOne(ctx, legon); err != nil {
		t.Fatal(err)
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, w.rest.ID, bson.M{"$set": bson.M{"online": model.OnlineOrdering{
		Enabled: true, Pickup: true, Delivery: true, PrepMinutes: 20, RoadFactor: 1.3, AllowLater: true,
	}}}); err != nil {
		t.Fatal(err)
	}
	s.invalidateRestaurant(ctx, w.rest.ID)
	return s, w, legon
}

func cartOf(w world, qty int) []CartLine {
	return []CartLine{{ItemID: w.item.ID.Hex(), Qty: qty}}
}

func TestStorefrontRoutesDeliveryToNearestBranch(t *testing.T) {
	s, w, legon := onlineWorld(t, model.PlanPro)
	ctx := context.Background()

	page, err := s.Storefront(ctx, w.rest.Slug)
	if err != nil || !page.Pickup || !page.Delivery || len(page.Branches) != 2 {
		t.Fatalf("storefront: %+v %v", page, err)
	}
	if page.Restaurant.Online.MaxActiveOrders != 0 || page.Restaurant.PaystackSubaccountCode != "" {
		t.Fatal("settings and payout details must not be public")
	}

	q, err := s.QuoteOnline(ctx, w.rest.Slug, CheckoutInput{Type: "delivery", Location: &nearLegon, Lines: cartOf(w, 2)})
	if err != nil || q.Delivery == nil {
		t.Fatalf("quote: %+v %v", q, err)
	}
	if q.Delivery.BranchID != legon.ID.Hex() || q.Delivery.Fee != 1000 || q.Delivery.DistanceKm > 2 {
		t.Fatalf("nearest branch should deliver: %+v", q.Delivery)
	}
	// Online orders carry no service charge: 2 × 11.00 + 7% tax + 10.00 delivery.
	if q.Subtotal != 2200 || q.Tax != 154 || q.Total != 2200+154+1000 {
		t.Fatalf("totals: %+v", q)
	}

	// Too far for any branch.
	far, _ := s.QuoteOnline(ctx, w.rest.Slug, CheckoutInput{Type: "delivery", Location: &kumasi, Lines: cartOf(w, 1)})
	if far.Delivery != nil || far.DeliveryError == "" {
		t.Fatalf("Kumasi should be out of range: %+v", far)
	}

	// The nearest branch is paused: the next one in range takes it, at its own fee.
	if _, err := s.c("branches").UpdateByID(ctx, legon.ID, bson.M{"$set": bson.M{"paused": true}}); err != nil {
		t.Fatal(err)
	}
	mid := model.GeoPoint{Lat: 5.5900, Lng: -0.1750} // ~4 km from both
	q2, _ := s.QuoteOnline(ctx, w.rest.Slug, CheckoutInput{Type: "delivery", Location: &mid, Lines: cartOf(w, 2)})
	if q2.Delivery == nil || q2.Delivery.BranchID != w.branch.ID.Hex() || q2.Delivery.Fee != 1800 {
		t.Fatalf("fallback branch: %+v %s", q2.Delivery, q2.DeliveryError)
	}
	// That band's minimum order applies.
	small, _ := s.QuoteOnline(ctx, w.rest.Slug, CheckoutInput{Type: "delivery", Location: &mid, Lines: cartOf(w, 1)})
	if small.BelowMinimum != 400 {
		t.Fatalf("minimum order: %+v", small)
	}
}

func TestOnlinePickupOrderPayTrackAndRefund(t *testing.T) {
	s, w, _ := onlineWorld(t, model.PlanStarter)
	ctx := context.Background()

	// Starter: pickup works, delivery doesn't, even if switched on.
	_, err := s.PlaceOnlineOrder(ctx, w.rest.Slug, CheckoutInput{Type: "delivery", Location: &nearOsu,
		Address: "12 Oxford St", Landmark: "Blue gate", Name: "Ama", Phone: "0241234567", Lines: cartOf(w, 1)})
	wantStatus(t, "delivery on Starter", err, 400)

	out, err := s.PlaceOnlineOrder(ctx, w.rest.Slug, CheckoutInput{Type: "pickup", BranchID: w.branch.ID.Hex(),
		Name: "Ama", Phone: "024 123 4567", Email: "ama@example.com", Lines: cartOf(w, 2)})
	if err != nil {
		t.Fatal(err)
	}
	o := out.Order
	if o.Status != model.OrderAwaitingPayment || o.Type != model.OrderTypePickup || o.ServiceCharge != 0 || out.Key == "" {
		t.Fatalf("new online order: %+v", o)
	}
	if o.GuestProfileID.IsZero() {
		t.Fatal("online customers join the customer list")
	}

	// The key is needed to follow it.
	_, err = s.TrackOnlineOrder(ctx, w.rest.Slug, o.ID, "wrong-key")
	wantStatus(t, "track with a wrong key", err, 404)

	ps, err := s.PayOnlineOrder(ctx, w.rest.Slug, o.ID, out.Key, "card", "")
	if err != nil || ps.Reference == "" {
		t.Fatalf("pay: %+v %v", ps, err)
	}
	if _, _, err := s.ConfirmReference(ctx, ps.Reference, "card"); err != nil {
		t.Fatal(err)
	}
	tr, err := s.TrackOnlineOrder(ctx, w.rest.Slug, o.ID, out.Key)
	if err != nil || tr.Order.Status != model.OrderNew || tr.ReceiptRef == "" {
		t.Fatalf("after paying: %+v %v", tr.Order.Status, err)
	}

	// Pickup is collected at "ready".
	for _, st := range []string{model.OrderPreparing, model.OrderReady, model.OrderServed} {
		if _, err := s.SetOrderStatus(ctx, w.owner(), o.ID, st); err != nil {
			t.Fatalf("%s: %v", st, err)
		}
	}

	// Refunds: a waiter can't; an owner can, once and no more than paid.
	_, err = s.RefundOrder(ctx, w.waiter(), o.ID, RefundInput{Reason: "Cold"})
	wantStatus(t, "waiter refunding", err, 403)
	_, err = s.RefundOrder(ctx, w.owner(), o.ID, RefundInput{Amount: o.Total + 1, Reason: "Too much"})
	wantStatus(t, "over-refund", err, 400)
	part, err := s.RefundOrder(ctx, w.owner(), o.ID, RefundInput{Amount: 500, Reason: "Missing drink"})
	if err != nil || part.Order.RefundedAmount != 500 || len(part.Refunds) != 1 || part.Refunds[0].Method != "paystack" {
		t.Fatalf("part refund: %+v %v", part, err)
	}
	rest, err := s.RefundOrder(ctx, w.owner(), o.ID, RefundInput{Reason: "Wrong order"})
	if err != nil || rest.Order.RefundedAmount != o.Total {
		t.Fatalf("refund the rest: %+v %v", rest.Order.RefundedAmount, err)
	}
	_, err = s.RefundOrder(ctx, w.owner(), o.ID, RefundInput{Reason: "Again"})
	wantStatus(t, "refund twice", err, 409)
	var rec model.Receipt
	_ = s.c("receipts").FindOne(ctx, bson.M{"orderId": o.ID}).Decode(&rec)
	if rec.RefundedAmount != o.Total {
		t.Fatalf("receipt shows refund: %d", rec.RefundedAmount)
	}
}

func TestDeliveryRiderFlow(t *testing.T) {
	s, w, _ := onlineWorld(t, model.PlanGrowth)
	ctx := context.Background()
	out, err := s.PlaceOnlineOrder(ctx, w.rest.Slug, CheckoutInput{Type: "delivery", Location: &nearOsu,
		Address: "12 Oxford St", Landmark: "Blue gate", Name: "Kojo", Phone: "0201112222", Lines: cartOf(w, 2)})
	if err != nil {
		t.Fatal(err)
	}
	o := out.Order
	if o.BranchID != w.branch.ID || o.Fulfilment.DeliveryFee != 1000 || o.Fulfilment.Location == nil || o.Fulfilment.DistanceKm <= 0 {
		t.Fatalf("delivery order: %+v", o.Fulfilment)
	}
	ps, _ := s.PayOnlineOrder(ctx, w.rest.Slug, o.ID, out.Key, "mobile_money", "")
	if _, _, err := s.ConfirmReference(ctx, ps.Reference, "mobile_money"); err != nil {
		t.Fatal(err)
	}
	var rec model.Receipt
	_ = s.c("receipts").FindOne(ctx, bson.M{"orderId": o.ID}).Decode(&rec)
	if rec.DeliveryFee != 1000 || rec.OrderType != model.OrderTypeDelivery {
		t.Fatalf("receipt: fee %d type %q", rec.DeliveryFee, rec.OrderType)
	}

	riderSt, rider := w.member(t, rbac.KeyRider, primitive.NilObjectID, primitive.NilObjectID)
	_, other := w.member(t, rbac.KeyRider, primitive.NilObjectID, primitive.NilObjectID)
	_, chef := w.member(t, rbac.KeyKitchen, primitive.NilObjectID, primitive.NilObjectID)
	_, mgr := w.member(t, rbac.KeyManager, primitive.NilObjectID, primitive.NilObjectID)

	_, err = s.PickUpDelivery(ctx, rider, o.ID)
	wantStatus(t, "pick up before ready", err, 409)
	if _, err := s.AssignRider(ctx, mgr, o.ID, riderSt.ID.Hex()); err != nil {
		t.Fatal(err)
	}
	_, err = s.AssignRider(ctx, mgr, o.ID, chef.StaffID.Hex())
	wantStatus(t, "assign someone who can't ride", err, 400)

	for _, st := range []string{model.OrderPreparing, model.OrderReady} {
		if _, err := s.SetOrderStatus(ctx, chef, o.ID, st); err != nil {
			t.Fatal(err)
		}
	}
	_, err = s.SetOrderStatus(ctx, w.owner(), o.ID, model.OrderServed)
	wantStatus(t, "serve a delivery from the board", err, 409)

	// Another rider sees only their own and unassigned ready ones.
	if list, _ := s.ListDeliveries(ctx, other); len(list) != 0 {
		t.Fatalf("other rider saw %d deliveries", len(list))
	}
	_, err = s.PickUpDelivery(ctx, other, o.ID)
	wantStatus(t, "take someone else's delivery", err, 403)
	got, err := s.PickUpDelivery(ctx, rider, o.ID)
	if err != nil || got.Status != model.OrderOutForDelivery || got.Fulfilment.OutAt == nil {
		t.Fatalf("pick up: %+v %v", got.Status, err)
	}
	if n, _ := s.c("messages").CountDocuments(ctx, bson.M{"orderId": o.ID, "kind": "order_on_its_way"}); n != 1 {
		t.Fatal("the customer should hear it's on its way")
	}
	_, err = s.CompleteDelivery(ctx, other, o.ID)
	wantStatus(t, "complete someone else's delivery", err, 403)
	done, err := s.CompleteDelivery(ctx, rider, o.ID)
	if err != nil || done.Status != model.OrderServed || done.Fulfilment.CompletedAt == nil {
		t.Fatalf("delivered: %+v %v", done.Status, err)
	}
}

func TestUnpaidOnlineOrdersExpireAndLatePaymentsRefund(t *testing.T) {
	s, w, _ := onlineWorld(t, model.PlanPro)
	ctx := context.Background()
	tick := s.clock(time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC))
	// Track stock so we can see it come back.
	if _, err := s.c("items").UpdateByID(ctx, w.item.ID, bson.M{"$set": bson.M{"trackStock": true, "stockRemaining": 5}}); err != nil {
		t.Fatal(err)
	}
	s.invalidateMenu(ctx, w.rest.ID)
	out, err := s.PlaceOnlineOrder(ctx, w.rest.Slug, CheckoutInput{Type: "pickup", Name: "Esi", Phone: "0551234567", Lines: cartOf(w, 2)})
	if err != nil {
		t.Fatal(err)
	}
	ps, _ := s.PayOnlineOrder(ctx, w.rest.Slug, out.Order.ID, out.Key, "card", "")

	tick(unpaidOnlineExpiry + time.Minute)
	s.ExpireUnpaidOnlineOrders(ctx)
	var o model.Order
	_ = s.c("orders").FindOne(ctx, bson.M{"_id": out.Order.ID}).Decode(&o)
	var it model.Item
	_ = s.c("items").FindOne(ctx, bson.M{"_id": w.item.ID}).Decode(&it)
	if o.Status != model.OrderCancelled || it.StockRemaining != 5 {
		t.Fatalf("expired: status %s, stock %d", o.Status, it.StockRemaining)
	}

	// The payment lands after all: it's refunded, once.
	_, _, err = s.ConfirmReference(ctx, ps.Reference, "card")
	if op := wantStatus(t, "late payment", err, 409); op.Reason != "refunded_late" {
		t.Fatalf("reason: %q", op.Reason)
	}
	_, _, _ = s.ConfirmReference(ctx, ps.Reference, "card") // a webhook retry
	n, _ := s.c("refunds").CountDocuments(ctx, bson.M{"orderId": o.ID})
	if n != 1 {
		t.Fatalf("late payment refunds: %d", n)
	}
}

func TestBranchDeliverySettingsAreChecked(t *testing.T) {
	s, w, _ := onlineWorld(t, model.PlanStarter)
	ctx := context.Background()
	_, owner := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)
	pt := osuPt
	_, err := s.SaveBranchDelivery(ctx, owner, w.branch.ID, BranchDeliveryInput{Location: &pt,
		Delivery: model.BranchDelivery{Enabled: true, Bands: []model.FeeBand{{UpToKm: 3, Fee: 500}}}})
	wantStatus(t, "delivery on Starter", err, 403)

	_, err = s.SaveBranchDelivery(ctx, owner, w.branch.ID, BranchDeliveryInput{Location: &pt,
		Delivery: model.BranchDelivery{Bands: []model.FeeBand{{UpToKm: 5, Fee: 500}, {UpToKm: 3, Fee: 900}}}})
	wantStatus(t, "fee steps must grow", err, 400)
	bad := model.GeoPoint{Lat: 120, Lng: 0}
	_, err = s.SaveBranchDelivery(ctx, owner, w.branch.ID, BranchDeliveryInput{Location: &bad})
	wantStatus(t, "impossible location", err, 400)
	_, err = s.SaveBranchDelivery(ctx, w.waiter(), w.branch.ID, BranchDeliveryInput{Location: &pt})
	wantStatus(t, "waiter editing delivery", err, 403)

	v, err := s.SaveBranchDelivery(ctx, owner, w.branch.ID, BranchDeliveryInput{Location: &pt,
		Delivery: model.BranchDelivery{Bands: []model.FeeBand{{UpToKm: 2.04, Fee: 500}}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range v.Branches {
		if b.ID == w.branch.ID.Hex() && (b.Delivery.Bands[0].UpToKm != 2 || b.Location == nil) {
			t.Fatalf("saved: %+v", b)
		}
	}
}

func TestOpeningHoursAcrossMidnight(t *testing.T) {
	rest := model.Restaurant{Timezone: "UTC", Hours: []model.DayHours{
		{Day: 1, Open: "18:00", Close: "02:00"}, // Tuesday evening into Wednesday
		{Day: 2, Closed: true},
	}}
	tue := func(h, m int) time.Time { return time.Date(2026, 12, 8, h, m, 0, 0, time.UTC) } // a Tuesday
	if st, _ := openStateAt(rest, model.Branch{}, tue(17, 59)); st.Open || st.OpensAt == nil || !st.OpensAt.Equal(tue(18, 0)) {
		t.Fatalf("before opening: %+v", st)
	}
	if st, _ := openStateAt(rest, model.Branch{}, tue(23, 30)); !st.Open || !st.ClosesAt.Equal(tue(26, 0)) {
		t.Fatalf("late evening: %+v", st)
	}
	if st, _ := openStateAt(rest, model.Branch{}, tue(25, 30)); !st.Open {
		t.Fatal("01:30 Wednesday is still Tuesday's service")
	}
	if st, _ := openStateAt(model.Restaurant{}, model.Branch{}, tue(4, 0)); !st.AlwaysOpen || !st.Open {
		t.Fatal("no hours means always open")
	}
}

// fakeGeo answers searches without the network.
type fakeGeo struct{ calls int }

func (f *fakeGeo) Search(_ context.Context, q string, _ geo.SearchOptions) ([]geo.Place, error) {
	f.calls++
	return []geo.Place{{Label: q + ", Accra", Name: q, Lat: 5.6, Lng: -0.18}}, nil
}
func (f *fakeGeo) Reverse(_ context.Context, lat, lng float64) (geo.Place, error) {
	return geo.Place{Label: "Oxford Street, Osu", Name: "Oxford Street", Lat: lat, Lng: lng}, nil
}

func TestPlaceSearchIsCachedAndShortQueriesSkipped(t *testing.T) {
	s, w, _ := onlineWorld(t, model.PlanPro)
	ctx := context.Background()
	fg := &fakeGeo{}
	s.Geo = fg
	s.Cache = cache.NewMemory("test") // the API always has a cache: memory or Redis
	if got, _ := s.PlacesForStore(ctx, w.rest.Slug, "ox"); len(got) != 0 || fg.calls != 0 {
		t.Fatal("queries under 3 letters shouldn't search")
	}
	for i := 0; i < 3; i++ {
		if got, err := s.PlacesForStore(ctx, w.rest.Slug, "Oxford  Street"); err != nil || len(got) != 1 {
			t.Fatalf("search: %v", err)
		}
	}
	if fg.calls != 1 {
		t.Fatalf("repeat searches should come from the cache: %d calls", fg.calls)
	}
	p, err := s.ReversePlace(ctx, 5.556, -0.182)
	if err != nil || p.Lat != 5.556 || p.Name != "Oxford Street" {
		t.Fatalf("reverse: %+v %v", p, err)
	}
	s.Geo = nil
	_, err = s.PlacesForStore(ctx, w.rest.Slug, "Something else")
	wantStatus(t, "search switched off", err, 503)
}

func TestLookupOnlineOrdersByPhone(t *testing.T) {
	s, w, _ := onlineWorld(t, model.PlanGrowth)
	ctx := context.Background()

	_, err := s.LookupOnlineOrdersByPhone(ctx, w.rest.Slug, "123")
	wantStatus(t, "short phone", err, 400)
	_, err = s.LookupOnlineOrdersByPhone(ctx, "no-such-restaurant", "0241234567")
	wantStatus(t, "missing restaurant", err, 404)

	// Place a delivery order with a local Ghana format, plus an unrelated customer's order.
	out, err := s.PlaceOnlineOrder(ctx, w.rest.Slug, CheckoutInput{
		Type: "delivery", Location: &nearOsu,
		Address: "12 Oxford St", Landmark: "Blue gate",
		Name: "Ama Mensah", Phone: "024 123 4567", Email: "ama@example.com",
		Notes: "Call at the gate", Lines: cartOf(w, 2),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.PlaceOnlineOrder(ctx, w.rest.Slug, CheckoutInput{
		Type: "pickup", BranchID: w.branch.ID.Hex(),
		Name: "Other Guest", Phone: "0559998888", Lines: cartOf(w, 1),
	}); err != nil {
		t.Fatal(err)
	}

	// Lookup works with local, +233, and bare 233 formats.
	for _, q := range []string{"024 123 4567", "+233 24 123 4567", "233241234567"} {
		list, err := s.LookupOnlineOrdersByPhone(ctx, w.rest.Slug, q)
		if err != nil {
			t.Fatalf("lookup %q: %v", q, err)
		}
		if len(list) != 1 || list[0].Order.ID != out.Order.ID {
			t.Fatalf("lookup %q: expected 1 order %s, got %d", q, out.Order.ID.Hex(), len(list))
		}
		got := list[0]
		if got.Key != "" || got.ReceiptRef != "" {
			t.Fatalf("lookup must not expose key or receipt ref: %+v", got)
		}
		if got.Order.GuestName != "" || got.Order.GuestPhone != "" || !got.Order.GuestProfileID.IsZero() {
			t.Fatalf("lookup must redact guest identity: %+v", got.Order)
		}
		if got.Order.Fulfilment == nil || got.Order.Fulfilment.Address != "" || got.Order.Fulfilment.Landmark != "" ||
			got.Order.Fulfilment.Phone != "" || got.Order.Fulfilment.Email != "" || got.Order.Fulfilment.Notes != "" ||
			got.Order.Fulfilment.Location != nil {
			t.Fatalf("lookup must redact private fulfilment fields: %+v", got.Order.Fulfilment)
		}
		if got.Order.Fulfilment.ReadyBy.IsZero() || got.Branch.Name == "" || got.Branch.Location == nil {
			t.Fatalf("lookup should keep safe tracking fields: %+v", got)
		}
	}

	// Unknown phone returns an empty list, not an error.
	none, err := s.LookupOnlineOrdersByPhone(ctx, w.rest.Slug, "0200000000")
	if err != nil || len(none) != 0 {
		t.Fatalf("unknown phone: %+v %v", none, err)
	}

	// Rider name appears only while out for delivery.
	ps, _ := s.PayOnlineOrder(ctx, w.rest.Slug, out.Order.ID, out.Key, "card", "")
	if _, _, err := s.ConfirmReference(ctx, ps.Reference, "card"); err != nil {
		t.Fatal(err)
	}
	riderSt, rider := w.member(t, rbac.KeyRider, primitive.NilObjectID, primitive.NilObjectID)
	_, chef := w.member(t, rbac.KeyKitchen, primitive.NilObjectID, primitive.NilObjectID)
	_, mgr := w.member(t, rbac.KeyManager, primitive.NilObjectID, primitive.NilObjectID)
	if _, err := s.AssignRider(ctx, mgr, out.Order.ID, riderSt.ID.Hex()); err != nil {
		t.Fatal(err)
	}
	for _, st := range []string{model.OrderPreparing, model.OrderReady} {
		if _, err := s.SetOrderStatus(ctx, chef, out.Order.ID, st); err != nil {
			t.Fatal(err)
		}
	}
	beforeOut, err := s.LookupOnlineOrdersByPhone(ctx, w.rest.Slug, "0241234567")
	if err != nil || beforeOut[0].Order.Fulfilment.RiderName != "" {
		t.Fatalf("rider name should stay hidden before pickup: %+v %v", beforeOut, err)
	}
	if _, err := s.PickUpDelivery(ctx, rider, out.Order.ID); err != nil {
		t.Fatal(err)
	}
	onWay, err := s.LookupOnlineOrdersByPhone(ctx, w.rest.Slug, "+233241234567")
	if err != nil || onWay[0].Order.Status != model.OrderOutForDelivery || onWay[0].Order.Fulfilment.RiderName == "" {
		t.Fatalf("rider name should appear while out for delivery: %+v %v", onWay, err)
	}
}
