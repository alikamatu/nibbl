package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/db"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/realtime"
	"github.com/nibbl-menu/nibbl/internal/storage"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func moduleRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("go.mod not found")
		}
		dir = parent
	}
}

func newSvc(t *testing.T) *Service {
	t.Helper()
	uri := os.Getenv("MONGO_URI")
	if uri == "" {
		uri = "mongodb://127.0.0.1:27017/?replicaSet=rs0"
	}
	ctx := context.Background()
	client, err := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if err != nil {
		t.Fatal(err)
	}
	if err := client.Ping(ctx, nil); err != nil {
		t.Fatal(err)
	}
	database := client.Database("nibbl_test_" + primitive.NewObjectID().Hex())
	if err := db.EnsureIndexes(ctx, database); err != nil {
		t.Fatal(err)
	}
	root := moduleRoot(t)
	cfg := config.Config{
		JWTSecret: "test-secret", PaystackSecret: "whsec_test", PaystackMode: "mock",
		AppBaseURL: "http://localhost:3000", APIPublicURL: "http://localhost:8080",
		StoragePath: t.TempDir(), DevReturnOTP: true,
		FontDir: filepath.Join(root, "assets/fonts"), BrandDir: filepath.Join(root, "assets/brand"),
		WinbackDay1: time.Hour, WinbackDay7: 48 * time.Hour, WinbackDay21: 72 * time.Hour,
	}
	t.Cleanup(func() {
		_ = database.Drop(context.Background())
		_ = client.Disconnect(context.Background())
	})
	return &Service{
		DB: database, Store: storage.NewLocal(cfg.StoragePath, cfg.APIPublicURL),
		Hub: realtime.New(), Pay: pay.New(cfg), Sender: messaging.LogProvider{}, Cfg: cfg,
	}
}

type world struct {
	s      *Service
	rest   model.Restaurant
	branch model.Branch
	table  model.Table
	item   model.Item
	sold   model.Item
	guest  model.GuestProfile
}

func (s *Service) boot(t *testing.T, plan string) world {
	t.Helper()
	ctx := context.Background()
	now := time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC) // Tuesday
	s.Now = func() time.Time { return now }
	w := world{s: s}
	w.rest = model.Restaurant{
		ID: primitive.NewObjectID(), Name: "Olive & Oak",
		Plan: plan, Address: "12 Market Street", Timezone: "UTC",
		Slug:             "olive-" + primitive.NewObjectID().Hex(),
		ServiceChargeBps: 1000, TaxBps: 700, TaxLabel: "Tax",
		QuietHours:   []model.QuietWindow{{Weekday: 2, StartMin: 14 * 60, EndMin: 17 * 60}},
		WelcomeQuiet: true, ReceiptQR: true, MessageCredits: 20,
		WelcomePercent: 15, WelcomeMinSpend: 1000, WelcomeDays: 30,
		StreakPercent: 25, StreakVisits: 3, CreatedAt: now,
	}
	w.branch = model.Branch{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Main", Address: w.rest.Address, CreatedAt: now}
	tok := primitive.NewObjectID().Hex()
	w.table = model.Table{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: w.branch.ID, Label: "Table 12", Token: "t-" + tok[len(tok)-10:], Seats: 4, Status: "free", CreatedAt: now}
	w.item = model.Item{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Margherita", Price: 1100, Active: true, Modifiers: []model.ModGroup{}}
	w.sold = model.Item{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Garden pizza", Price: 1500, Active: true, SoldOut: true, Modifiers: []model.ModGroup{}}
	w.guest = model.GuestProfile{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Ama", Phone: "+15550100012", Consent: true, UnsubToken: "unsub-ama", Tags: []string{"new"}, CreatedAt: now}
	for _, doc := range []any{w.rest, w.branch, w.table, w.item, w.sold, w.guest} {
		var coll string
		switch doc.(type) {
		case model.Restaurant:
			coll = "restaurants"
		case model.Branch:
			coll = "branches"
		case model.Table:
			coll = "tables"
		case model.Item:
			coll = "items"
		case model.GuestProfile:
			coll = "guest_profiles"
		}
		if _, err := s.c(coll).InsertOne(ctx, doc); err != nil {
			t.Fatal(err)
		}
	}
	return w
}

func (w world) owner() Actor {
	return Actor{RestaurantID: w.rest.ID, Role: model.RoleOwner}
}
func (w world) kitchen() Actor {
	return Actor{RestaurantID: w.rest.ID, Role: model.RoleKitchen}
}
func (w world) waiter() Actor {
	return Actor{RestaurantID: w.rest.ID, Role: model.RoleWaiter}
}

func (w world) orderPaid(t *testing.T, coupon string) model.Order {
	t.Helper()
	ctx := context.Background()
	if _, err := w.s.AddLine(ctx, w.table.Token, w.item.ID, 1, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := w.s.PlaceOrder(ctx, w.table.Token, coupon, w.guest.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.s.MarkCounterPaid(ctx, w.owner(), order.ID); err != nil {
		t.Fatal(err)
	}
	got, err := w.s.ownOrder(ctx, w.owner(), order.ID)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestPlaceOrderSoldOutAndTotals(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	if _, err := s.AddLine(ctx, w.table.Token, w.sold.ID, 1, nil, ""); err == nil {
		t.Fatal("sold out item was added")
	}
	if _, err := s.AddLine(ctx, w.table.Token, w.item.ID, 1, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := s.PlaceOrder(ctx, w.table.Token, "", w.guest.ID)
	if err != nil {
		t.Fatal(err)
	}
	if order.Subtotal != 1100 || order.ServiceCharge != 110 || order.Tax != 77 || order.Total != 1287 {
		t.Fatalf("totals sub=%d service=%d tax=%d total=%d", order.Subtotal, order.ServiceCharge, order.Tax, order.Total)
	}
	if order.Status != model.OrderAwaitingPayment || order.PaymentStatus != model.PayUnpaid {
		t.Fatalf("status %s %s", order.Status, order.PaymentStatus)
	}
	// Unsettled orders must not appear on the kitchen board yet.
	board, err := s.ListOrders(ctx, w.owner(), primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range board {
		if o.ID == order.ID {
			t.Fatalf("unpaid order appeared on kitchen board before payment settlement")
		}
	}
	cart, err := s.cartFor(ctx, TableContext{Table: w.table, Restaurant: w.rest, Branch: w.branch})
	if err != nil || len(cart.Lines) != 0 {
		t.Fatalf("cart not cleared: %+v %v", cart.Lines, err)
	}
}

func TestPayLaterThenCounterIsAtomic(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	if _, err := s.AddLine(ctx, w.table.Token, w.item.ID, 1, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := s.PlaceOrder(ctx, w.table.Token, "", w.guest.ID)
	if err != nil {
		t.Fatal(err)
	}
	started, err := s.StartPayment(ctx, w.table.Token, order.ID, "pay_later", "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if started.Order.Status != model.OrderNew || started.Order.PaymentStatus != model.PayLater || started.Receipt != nil {
		t.Fatalf("pay later should promote order to new without creating a receipt: %+v", started)
	}
	paid, rec, err := s.MarkCounterPaid(ctx, w.waiter(), order.ID)
	if err != nil {
		t.Fatal(err)
	}
	if paid.PaymentStatus != model.PayPaid || rec == nil || rec.Number == "" {
		t.Fatalf("paid=%s receipt=%v", paid.PaymentStatus, rec)
	}
	if rec.RestaurantName != "Olive & Oak" || rec.Total != order.Total {
		t.Fatalf("receipt %+v", rec)
	}
	var guest model.GuestProfile
	if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": w.guest.ID}).Decode(&guest); err != nil {
		t.Fatal(err)
	}
	if guest.VisitCount != 1 || guest.TotalSpend != order.Total {
		t.Fatalf("guest visits=%d spend=%d", guest.VisitCount, guest.TotalSpend)
	}
	n, _ := s.c("coupon_codes").CountDocuments(ctx, bson.M{"restaurantId": w.rest.ID, "guestProfileId": w.guest.ID})
	if n != 1 {
		t.Fatalf("expected one next-visit coupon, got %d", n)
	}
	// Second confirmation must not double the visit or the receipt.
	again, rec2, err := s.MarkCounterPaid(ctx, w.owner(), order.ID)
	if err != nil {
		t.Fatal(err)
	}
	if again.PaymentStatus != model.PayPaid || rec2.Number != rec.Number {
		t.Fatalf("idempotent mark paid failed")
	}
	_ = s.c("guest_profiles").FindOne(ctx, bson.M{"_id": w.guest.ID}).Decode(&guest)
	if guest.VisitCount != 1 || guest.TotalSpend != order.Total {
		t.Fatalf("guest totals doubled: visits=%d spend=%d", guest.VisitCount, guest.TotalSpend)
	}
	rn, _ := s.c("receipts").CountDocuments(ctx, bson.M{"orderId": order.ID})
	if rn != 1 {
		t.Fatalf("receipts %d", rn)
	}
	pdfBytes, err := s.EnsureReceiptPDF(ctx, rec)
	if err != nil {
		t.Fatal(err)
	}
	if len(pdfBytes) < 5 || string(pdfBytes[:4]) != "%PDF" {
		t.Fatalf("pdf header %q", pdfBytes[:8])
	}
}

func sign(secret string, body []byte) string {
	mac := hmac.New(sha512.New, []byte(secret))
	_, _ = mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

func TestWebhookSignatureIdempotent(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	if _, err := s.AddLine(ctx, w.table.Token, w.item.ID, 1, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := s.PlaceOrder(ctx, w.table.Token, "", w.guest.ID)
	if err != nil {
		t.Fatal(err)
	}
	started, err := s.StartPayment(ctx, w.table.Token, order.ID, "paystack", "card", "", "ama@example.com")
	if err != nil {
		t.Fatal(err)
	}
	var payment model.Payment
	if err := s.c("payments").FindOne(ctx, bson.M{"reference": started.Reference}).Decode(&payment); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{
		"event": "charge.success",
		"data": map[string]any{
			"id": 42, "reference": started.Reference, "amount": payment.Amount,
			"status": "success", "channel": "card",
		},
	})
	if err := s.ApplyWebhook(ctx, body, "not-a-signature"); err == nil {
		t.Fatal("invalid signature accepted")
	}
	sig := sign(s.Cfg.PaystackSecret, body)
	if err := s.ApplyWebhook(ctx, body, sig); err != nil {
		t.Fatal(err)
	}
	if err := s.ApplyWebhook(ctx, body, sig); err != nil {
		t.Fatal(err)
	}
	var guest model.GuestProfile
	_ = s.c("guest_profiles").FindOne(ctx, bson.M{"_id": w.guest.ID}).Decode(&guest)
	if guest.VisitCount != 1 || guest.TotalSpend != order.Total {
		t.Fatalf("webhook not idempotent: visits=%d spend=%d want spend=%d", guest.VisitCount, guest.TotalSpend, order.Total)
	}
	n, _ := s.c("receipts").CountDocuments(ctx, bson.M{"orderId": order.ID})
	if n != 1 {
		t.Fatalf("receipts %d", n)
	}
	paid, err := s.ownOrder(ctx, w.owner(), order.ID)
	if err != nil || paid.PaymentStatus != model.PayPaid || paid.PaymentMethod != "card" {
		t.Fatalf("order %+v %v", paid.PaymentStatus, err)
	}
}

func TestCouponRedemptionRules(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	now := s.now()
	quiet := model.CouponCode{
		ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Code: "QUIET-HOUR", Kind: "percent", Value: 15,
		MinSpend: 1000, QuietOnly: true, OneTime: true, Offer: "15% off", Status: model.CouponIssued,
		ExpiresAt: now.Add(24 * time.Hour), CreatedAt: now, Source: "quiet",
	}
	fixed := model.CouponCode{
		ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Code: "SAVE-200", Kind: "fixed", Value: 200,
		MinSpend: 2000, OneTime: true, Offer: "Welcome coupon", Status: model.CouponIssued,
		ExpiresAt: now.Add(24 * time.Hour), CreatedAt: now, GuestProfileID: w.guest.ID,
	}
	if _, err := s.c("coupon_codes").InsertMany(ctx, []any{quiet, fixed}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.quoteCoupon(ctx, w.rest, 500, "QUIET-HOUR"); err == nil {
		t.Fatal("min spend should block")
	}
	// Tuesday 15:00 is inside the quiet window.
	if _, disc, err := s.quoteCoupon(ctx, w.rest, 2000, "QUIET-HOUR"); err != nil || disc != 300 {
		t.Fatalf("quiet redeem disc=%d err=%v", disc, err)
	}
	s.Now = func() time.Time { return time.Date(2026, 12, 8, 18, 0, 0, 0, time.UTC) }
	if _, _, err := s.quoteCoupon(ctx, w.rest, 2000, "QUIET-HOUR"); err == nil {
		t.Fatal("outside quiet hours should fail")
	}
	s.Now = func() time.Time { return now }
	if _, err := s.AddLine(ctx, w.table.Token, w.item.ID, 2, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := s.PlaceOrder(ctx, w.table.Token, "SAVE-200", w.guest.ID)
	if err != nil {
		t.Fatal(err)
	}
	if order.Subtotal != 2200 || order.Discount != 200 {
		t.Fatalf("discount not applied: sub=%d disc=%d", order.Subtotal, order.Discount)
	}
	if _, _, err := s.MarkCounterPaid(ctx, w.owner(), order.ID); err != nil {
		t.Fatal(err)
	}
	var redeemed model.CouponCode
	if err := s.c("coupon_codes").FindOne(ctx, bson.M{"code": "SAVE-200"}).Decode(&redeemed); err != nil {
		t.Fatal(err)
	}
	if redeemed.Status != model.CouponRedeemed {
		t.Fatalf("status %s", redeemed.Status)
	}
	if _, err := s.AddLine(ctx, w.table.Token, w.item.ID, 2, nil, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PlaceOrder(ctx, w.table.Token, "SAVE-200", w.guest.ID); err == nil {
		t.Fatal("coupon redeemed twice")
	}
}

func TestTenantIsolation(t *testing.T) {
	s := newSvc(t)
	a := s.boot(t, model.PlanPro)
	b := s.boot(t, model.PlanStarter)
	ctx := context.Background()
	if _, err := s.AddLine(ctx, b.table.Token, b.item.ID, 1, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := s.PlaceOrder(ctx, b.table.Token, "", primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	list, err := s.ListOrders(ctx, a.owner(), primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range list {
		if o.ID == order.ID || o.RestaurantID == b.rest.ID {
			t.Fatalf("tenant A saw tenant B order")
		}
	}
	if _, err := s.ownOrder(ctx, a.owner(), order.ID); err == nil {
		t.Fatal("tenant A fetched tenant B order")
	}
	if _, _, err := s.MarkCounterPaid(ctx, a.owner(), order.ID); err == nil {
		t.Fatal("tenant A marked tenant B paid")
	}
}

func TestRoles(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanStarter)
	ctx := context.Background()
	if _, err := s.SaveItem(ctx, w.kitchen(), primitive.NilObjectID, ItemInput{CategoryID: primitive.NewObjectID().Hex(), Name: "X", Price: 100}); err == nil {
		t.Fatal("kitchen edited the menu")
	}
	if _, err := s.ListCustomers(ctx, w.kitchen(), "", ""); err == nil {
		t.Fatal("kitchen opened the customer list")
	}
	if _, err := s.AnalyticsReport(ctx, w.owner(), time.Time{}, time.Time{}, primitive.NilObjectID); err == nil {
		t.Fatal("starter plan opened analytics")
	}
	order := w.orderPaid(t, "")
	// orderPaid leaves it served? No, status stays new and payment paid. Walk the board.
	if _, err := s.SetOrderStatus(ctx, w.waiter(), order.ID, model.OrderPreparing); err == nil {
		t.Fatal("waiter started preparing")
	}
	if _, err := s.SetOrderStatus(ctx, w.kitchen(), order.ID, model.OrderServed); err == nil {
		t.Fatal("kitchen marked served")
	}
	prep, err := s.SetOrderStatus(ctx, w.kitchen(), order.ID, model.OrderPreparing)
	if err != nil || prep.Status != model.OrderPreparing {
		t.Fatal(err)
	}
	ready, err := s.SetOrderStatus(ctx, w.kitchen(), order.ID, model.OrderReady)
	if err != nil || ready.Status != model.OrderReady {
		t.Fatal(err)
	}
	served, err := s.SetOrderStatus(ctx, w.waiter(), order.ID, model.OrderServed)
	if err != nil || served.Status != model.OrderServed {
		t.Fatal(err)
	}
}

func TestSplitBillPartialThenSettled(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	if _, err := s.AddLine(ctx, w.table.Token, w.item.ID, 1, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := s.PlaceOrder(ctx, w.table.Token, "", w.guest.ID)
	if err != nil {
		t.Fatal(err)
	}
	split, err := s.SplitEqual(ctx, w.table.Token, order.ID, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(split.Splits) != 2 || split.Splits[0].Amount+split.Splits[1].Amount != order.Total {
		t.Fatalf("splits %+v", split.Splits)
	}
	started, err := s.StartPayment(ctx, w.table.Token, order.ID, "paystack", "mobile_money", split.Splits[0].ID, "")
	if err != nil {
		t.Fatal(err)
	}
	partial, rec, err := s.ConfirmReference(ctx, started.Reference, "mobile_money")
	if err != nil {
		t.Fatal(err)
	}
	if partial.PaymentStatus != model.PayPartial || rec != nil {
		t.Fatalf("expected partial without receipt, got %s rec=%v", partial.PaymentStatus, rec != nil)
	}
	full, rec, err := s.MarkCounterPaid(ctx, w.waiter(), order.ID)
	if err != nil {
		t.Fatal(err)
	}
	if full.PaymentStatus != model.PayPaid || rec == nil {
		t.Fatalf("not settled")
	}
	var guest model.GuestProfile
	_ = s.c("guest_profiles").FindOne(ctx, bson.M{"_id": w.guest.ID}).Decode(&guest)
	if guest.VisitCount != 1 {
		t.Fatalf("visits %d", guest.VisitCount)
	}
}

func TestAnalyticsReturnRateAndPeak(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	now := s.now()
	type visit struct {
		guest primitive.ObjectID
		at    time.Time
		hour  int
	}
	guests := []model.GuestProfile{w.guest}
	for i, name := range []string{"Noor", "Leo", "Mira"} {
		g := model.GuestProfile{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: name, Phone: "+1555010002" + string(rune('0'+i)), Consent: true, CreatedAt: now}
		guests = append(guests, g)
		if _, err := s.c("guest_profiles").InsertOne(ctx, g); err != nil {
			t.Fatal(err)
		}
	}
	// Ama 2, Noor 2, Leo 1, Mira 1 → return rate 2/4 = 0.5. Hour 19 is the peak.
	rows := []visit{
		{guests[0].ID, now.Add(-72 * time.Hour), 19},
		{guests[0].ID, now.Add(-26 * time.Hour), 19},
		{guests[1].ID, now.Add(-96 * time.Hour), 12},
		{guests[1].ID, now.Add(-30 * time.Hour), 19},
		{guests[2].ID, now.Add(-50 * time.Hour), 13},
		{guests[3].ID, now.Add(-40 * time.Hour), 18},
	}
	for i, row := range rows {
		at := time.Date(row.at.Year(), row.at.Month(), row.at.Day(), row.hour, 10, 0, 0, time.UTC)
		if !at.Before(now) {
			at = at.AddDate(0, 0, -1)
		}
		o := model.Order{
			ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: w.branch.ID, TableID: w.table.ID,
			TableLabel: "Table 12", Number: "ORD-T" + string(rune('A'+i)), GuestProfileID: row.guest,
			Lines:  []model.OrderLine{{ID: "l", ItemID: w.item.ID, Name: "Margherita", Qty: 1, UnitPrice: 1100, LineTotal: 1100}},
			Status: model.OrderServed, PaymentStatus: model.PayPaid, Subtotal: 1100, Total: 1100,
			CreatedAt: at, PaidAt: &at, UpdatedAt: at,
		}
		if _, err := s.c("orders").InsertOne(ctx, o); err != nil {
			t.Fatal(err)
		}
	}
	// Anonymous orders must not change the return rate, and they fill hour 19.
	for i := 0; i < 3; i++ {
		at := now.AddDate(0, 0, -(i + 1))
		at = time.Date(at.Year(), at.Month(), at.Day(), 19, 20, 0, 0, time.UTC)
		o := model.Order{
			ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: w.branch.ID, TableID: w.table.ID,
			Lines:  []model.OrderLine{{Name: "Iced latte", Qty: 1, UnitPrice: 350, LineTotal: 350}},
			Status: model.OrderServed, PaymentStatus: model.PayPaid, Subtotal: 350, Total: 350, CreatedAt: at, PaidAt: &at,
		}
		if _, err := s.c("orders").InsertOne(ctx, o); err != nil {
			t.Fatal(err)
		}
	}
	from := now.Add(-30 * 24 * time.Hour)
	to := now.Add(time.Second)
	report, err := s.AnalyticsReport(ctx, w.owner(), from, to, primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	if report.GuestsWithOrders != 4 || report.ReturningGuests != 2 || report.ReturnRate != 0.5 {
		t.Fatalf("return rate guests=%d returning=%d rate=%v", report.GuestsWithOrders, report.ReturningGuests, report.ReturnRate)
	}
	if report.OrderCount != 9 || report.Revenue != 6*1100+3*350 {
		t.Fatalf("count=%d revenue=%d", report.OrderCount, report.Revenue)
	}
	if report.AverageOrderValue != float64(report.Revenue)/float64(report.OrderCount) {
		t.Fatal("aov mismatch")
	}
	if len(report.PeakHours) != 24 || report.PeakHours[19].Orders == 0 {
		t.Fatalf("peak hours not rendered: %+v", report.PeakHours)
	}
	maxH, maxN := -1, -1
	for _, h := range report.PeakHours {
		if h.Orders > maxN {
			maxN = h.Orders
			maxH = h.Hour
		}
	}
	if maxH != 19 {
		t.Fatalf("peak hour %d (%d orders)", maxH, maxN)
	}
	// Independent recount from the collection.
	cur, err := s.c("orders").Find(ctx, bson.M{"restaurantId": w.rest.ID, "paymentStatus": model.PayPaid, "createdAt": bson.M{"$gte": from, "$lt": to}})
	if err != nil {
		t.Fatal(err)
	}
	defer cur.Close(ctx)
	visits := map[primitive.ObjectID]int{}
	var revenue int64
	hours := [24]int{}
	n := 0
	for cur.Next(ctx) {
		var o model.Order
		if err := cur.Decode(&o); err != nil {
			t.Fatal(err)
		}
		n++
		revenue += o.Total
		hours[o.CreatedAt.UTC().Hour()]++
		if !o.GuestProfileID.IsZero() {
			visits[o.GuestProfileID]++
		}
	}
	ret := 0
	for _, c := range visits {
		if c >= 2 {
			ret++
		}
	}
	if n != report.OrderCount || revenue != report.Revenue || ret != report.ReturningGuests || len(visits) != report.GuestsWithOrders {
		t.Fatalf("independent mismatch n=%d rev=%d ret=%d guests=%d", n, revenue, ret, len(visits))
	}
	for h, c := range hours {
		if report.PeakHours[h].Orders != c {
			t.Fatalf("hour %d api=%d raw=%d", h, report.PeakHours[h].Orders, c)
		}
	}
}

func TestQuietHourDetection(t *testing.T) {
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC) // Tuesday
	var times []time.Time
	for d := 0; d < 7; d++ {
		day := base.AddDate(0, 0, d)
		for _, hour := range []int{12, 13, 14, 15, 16, 18, 19, 20} {
			if day.Weekday() == time.Tuesday && (hour == 14 || hour == 15 || hour == 16) {
				continue
			}
			times = append(times, time.Date(day.Year(), day.Month(), day.Day(), hour, 0, 0, 0, time.UTC))
		}
	}
	win := DetectQuietHours(times, "UTC")
	if win.Weekday != int(time.Tuesday) || win.StartMin != 14*60 || win.EndMin != 17*60 {
		t.Fatalf("detected %+v", win)
	}
}

func TestWinbackJob(t *testing.T) {
	s := newSvc(t)
	s.Cfg.WinbackDay1 = -time.Second
	w := s.boot(t, model.PlanPro)
	order := w.orderPaid(t, "")
	if order.PaymentStatus != model.PayPaid {
		t.Fatal(order.PaymentStatus)
	}
	n, err := s.ProcessDueJobs(context.Background(), 10)
	if err != nil || n < 1 {
		t.Fatalf("jobs %d %v", n, err)
	}
	count, err := s.c("messages").CountDocuments(context.Background(), bson.M{"kind": "winback.day1", "restaurantId": w.rest.ID})
	if err != nil || count != 1 {
		t.Fatalf("messages %d %v", count, err)
	}
}

func TestStaffLoginRoundTrip(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	hash, err := auth.HashPassword("nibbl-demo")
	if err != nil {
		t.Fatal(err)
	}
	st := model.Staff{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Nia", Email: "owner@olive.test", PasswordHash: hash, Role: model.RoleOwner, Active: true, CreatedAt: s.now()}
	if _, err := s.c("staff").InsertOne(context.Background(), st); err != nil {
		t.Fatal(err)
	}
	out, err := s.Login(context.Background(), "owner@olive.test", "nibbl-demo")
	if err != nil || out.Token == "" || out.Restaurant.ID != w.rest.ID {
		t.Fatal(err)
	}
	if _, err := s.Login(context.Background(), "owner@olive.test", "wrong-pass"); err == nil {
		t.Fatal("bad password accepted")
	}
}

func TestRegisterGuestLinksOrderAndEmailsReceipt(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()

	// Guest places & pays anonymously (no guestProfileId stored on order).
	if _, err := s.AddLine(ctx, w.table.Token, w.item.ID, 1, nil, ""); err != nil {
		t.Fatal(err)
	}
	order, err := s.PlaceOrder(ctx, w.table.Token, "", primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.MarkCounterPaid(ctx, w.owner(), order.ID); err != nil {
		t.Fatal(err)
	}

	// Register afterwards with email & orderId -> must link order, backfill stats, and log receipt email.
	reg, err := s.RegisterGuest(ctx, w.table.Token, RegisterInput{
		Name: "Kofi Mensah", Phone: "024 555 0199", Email: "kofi@example.com", Consent: true, OrderID: order.ID,
	})
	if err != nil || !reg.Known || reg.Guest == nil {
		t.Fatalf("register failed: %+v %v", reg, err)
	}
	if reg.Guest.VisitCount != 1 {
		t.Fatalf("expected visitCount=1 after linking paid order, got %d", reg.Guest.VisitCount)
	}
	customers, err := s.ListCustomers(ctx, w.owner(), "kofi", "")
	if err != nil || len(customers) != 1 {
		t.Fatalf("expected 1 customer in CRM, got %d %v", len(customers), err)
	}
	if customers[0].TotalSpend != order.Total || customers[0].Email != "kofi@example.com" {
		t.Fatalf("customer stats wrong: spend=%d want=%d email=%q", customers[0].TotalSpend, order.Total, customers[0].Email)
	}
	recEmails, _ := s.c("messages").CountDocuments(ctx, bson.M{"restaurantId": w.rest.ID, "kind": "guest_receipt", "to": "kofi@example.com"})
	if recEmails != 1 {
		t.Fatalf("expected 1 guest_receipt email logged, got %d", recEmails)
	}
}
