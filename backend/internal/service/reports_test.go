package service

import (
	"bytes"
	"context"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// reportWorld is a Pro restaurant (UTC) that joined in September, with
// paid orders in October and November and refunds either side of the month.
func reportWorld(t *testing.T) (*Service, world, []model.Order) {
	t.Helper()
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	if _, err := s.c("restaurants").UpdateByID(ctx, w.rest.ID, bson.M{"$set": bson.M{"createdAt": time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)}}); err != nil {
		t.Fatal(err)
	}
	s.invalidateRestaurant(ctx, w.rest.ID)
	at := func(d, h int, m time.Month) time.Time { return time.Date(2026, m, d, h, 0, 0, 0, time.UTC) }
	paid := func(when time.Time, typ string, total, tip int64, item string, qty int, guest primitive.ObjectID) model.Order {
		p := when.Add(5 * time.Minute)
		o := model.Order{
			ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: w.branch.ID, Number: "ORD-" + primitive.NewObjectID().Hex()[18:],
			Type: typ, Status: model.OrderServed, PaymentStatus: model.PayPaid, PaymentMethod: "card",
			Subtotal: total - tip, Total: total, Tip: tip, Lines: []model.OrderLine{{ID: "l", Name: item, Qty: qty, LineTotal: total - tip}},
			GuestProfileID: guest, CreatedAt: when, PaidAt: &p, UpdatedAt: when, Splits: []model.Split{},
		}
		if typ == model.OrderTypeDelivery {
			done := p.Add(40 * time.Minute)
			o.Fulfilment = &model.Fulfilment{DeliveryFee: 1000, DistanceKm: 4.2, RiderName: "Kojo", CompletedAt: &done}
		}
		return o
	}
	// Ama has been coming since the summer; the new guest first came in November.
	_, _ = s.c("guest_profiles").UpdateByID(ctx, w.guest.ID, bson.M{"$set": bson.M{"createdAt": time.Date(2026, 7, 1, 0, 0, 0, 0, time.UTC)}})
	newGuest := model.GuestProfile{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "New", Phone: "0240000001", UnsubToken: "u1", CreatedAt: at(3, 9, time.November)}
	_, _ = s.c("guest_profiles").InsertOne(ctx, newGuest)
	orders := []model.Order{
		// October: two orders, 30.00 in all.
		paid(at(10, 12, time.October), "", 1000, 0, "Jollof", 1, primitive.NilObjectID),
		paid(at(20, 19, time.October), "", 2000, 0, "Jollof", 2, primitive.NilObjectID),
		// November: dine-in, pickup and delivery. 2 Nov 2026 is a Monday.
		paid(at(2, 13, time.November), "", 2500, 500, "Jollof", 2, w.guest.ID),
		paid(at(7, 19, time.November), model.OrderTypePickup, 3000, 0, "Waakye", 3, newGuest.ID),
		paid(at(7, 20, time.November), model.OrderTypeDelivery, 4500, 0, "Jollof", 1, newGuest.ID),
	}
	for _, o := range orders {
		if _, err := s.c("orders").InsertOne(ctx, o); err != nil {
			t.Fatal(err)
		}
	}
	refund := func(o model.Order, amount int64, when time.Time) {
		_, _ = s.c("refunds").InsertOne(ctx, model.Refund{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: o.BranchID,
			OrderID: o.ID, Amount: amount, Reason: "test", Method: "manual", Status: model.RefundProcessed, CreatedAt: when})
	}
	refund(orders[3], 700, at(8, 10, time.November))  // counts in November
	refund(orders[4], 4500, at(2, 10, time.December)) // November order, refunded in December
	_, _ = s.c("feedback").InsertMany(ctx, []any{
		model.Feedback{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: w.branch.ID, Rating: 5, CreatedAt: at(3, 10, time.November)},
		model.Feedback{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: w.branch.ID, Rating: 2, CreatedAt: at(4, 10, time.November)},
	})
	return s, w, orders
}

func TestMonthlyReportNumbers(t *testing.T) {
	s, w, _ := reportWorld(t)
	ctx := context.Background()
	_, owner := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)

	r, err := s.Report(ctx, owner, "2026-11", primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	sa := r.Sales
	if sa.Orders != 3 || sa.Gross != 10000 || sa.Refunds != 700 || sa.Net != 9300 || sa.AverageOrder != 3333 || sa.Tips != 500 || sa.DeliveryFees != 1000 {
		t.Fatalf("sales: %+v", sa)
	}
	// The December refund of a November order doesn't touch November.
	if r.Prev.Orders != 2 || r.Prev.Gross != 3000 || r.Prev.Net != 3000 {
		t.Fatalf("previous month: %+v", r.Prev)
	}
	if len(r.Days) != 30 || r.Days[1].Sales != 2500 || r.Days[6].Orders != 2 {
		t.Fatalf("days: %d %+v %+v", len(r.Days), r.Days[1], r.Days[6])
	}
	if r.Weekdays[0].Orders != 1 || r.Weekdays[5].Orders != 2 || r.Hours[19].Sales != 3000 {
		t.Fatalf("weekdays/hours: %+v %+v %+v", r.Weekdays[0], r.Weekdays[5], r.Hours[19])
	}
	if r.TopItems[0].Label != "Jollof" || r.TopItems[0].Orders != 3 || r.TopItems[1].Label != "Waakye" {
		t.Fatalf("top items: %+v", r.TopItems)
	}
	types := map[string]int64{}
	for _, sl := range r.ByType {
		types[sl.Key] = sl.Sales
	}
	if types[model.OrderTypeDineIn] != 2500 || types[model.OrderTypePickup] != 3000 || types[model.OrderTypeDelivery] != 4500 {
		t.Fatalf("by type: %+v", r.ByType)
	}
	if r.Delivery.Count != 1 || r.Delivery.Fees != 1000 || r.Delivery.AverageKm != 4.2 || r.Delivery.AverageMinutes != 40 || len(r.Delivery.Riders) != 1 {
		t.Fatalf("delivery: %+v", r.Delivery)
	}
	if r.Guests.Identified != 2 || r.Guests.New != 1 || r.Guests.Returning != 1 {
		t.Fatalf("guests: %+v", r.Guests)
	}
	if r.Feedback.Count != 2 || r.Feedback.Average != 3.5 || r.Feedback.Low != 1 {
		t.Fatalf("feedback: %+v", r.Feedback)
	}

	// The PDF renders.
	file, name, err := s.ReportPDF(ctx, owner, "2026-11", primitive.NilObjectID)
	if err != nil || !bytes.HasPrefix(file, []byte("%PDF")) || name != Slugify(w.rest.Name)+"-report-2026-11.pdf" {
		t.Fatalf("pdf: %d bytes, %q, %v", len(file), name, err)
	}

	// Analytics agree: revenue is after refunds.
	a, err := s.AnalyticsReport(ctx, owner, time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC), time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC), primitive.NilObjectID)
	if err != nil || a.GrossRevenue != 10000 || a.Refunds.Amount != 700 || a.Revenue != 9300 {
		t.Fatalf("analytics: gross %d refunds %d revenue %d %v", a.GrossRevenue, a.Refunds.Amount, a.Revenue, err)
	}
}

func TestMonthlyReportIsKeptAndScoped(t *testing.T) {
	s, w, _ := reportWorld(t)
	ctx := context.Background()
	_, owner := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)

	first, err := s.Report(ctx, owner, "2026-11", primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	// A late order changes nothing in a kept month.
	late := model.Order{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: w.branch.ID, PaymentStatus: model.PayPaid,
		Total: 99900, CreatedAt: time.Date(2026, 11, 15, 12, 0, 0, 0, time.UTC), Splits: []model.Split{}}
	_, _ = s.c("orders").InsertOne(ctx, late)
	again, _ := s.Report(ctx, owner, "2026-11", primitive.NilObjectID)
	if again.Sales.Gross != first.Sales.Gross || again.ID != first.ID {
		t.Fatal("a kept month's report must not change")
	}
	// The month in progress is live and never kept.
	cur, err := s.Report(ctx, owner, "2026-12", primitive.NilObjectID)
	if err != nil || !cur.Partial {
		t.Fatalf("current month: %+v %v", cur.Partial, err)
	}
	if n, _ := s.c("reports").CountDocuments(ctx, bson.M{"month": "2026-12"}); n != 0 {
		t.Fatal("the month in progress must not be stored")
	}
	_, err = s.Report(ctx, owner, "2027-01", primitive.NilObjectID)
	wantStatus(t, "future month", err, 400)
	_, err = s.Report(ctx, owner, "2026-08", primitive.NilObjectID)
	wantStatus(t, "before joining", err, 404)
	_, err = s.Report(ctx, w.waiter(), "2026-11", primitive.NilObjectID)
	wantStatus(t, "waiter reading reports", err, 403)

	// A branch-bound manager only ever gets their branch.
	other := model.Branch{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Airport"}
	_, _ = s.c("branches").InsertOne(ctx, other)
	_, mgr := w.member(t, rbac.KeyManager, primitive.NilObjectID, other.ID)
	mine, err := s.Report(ctx, mgr, "2026-11", primitive.NilObjectID)
	if err != nil || mine.BranchID != other.ID || mine.Sales.Orders != 0 {
		t.Fatalf("branch report: %+v %v", mine.Sales, err)
	}

	months, err := s.ReportMonths(ctx, owner, primitive.NilObjectID)
	if err != nil || len(months) == 0 || months[0].Month != "2026-12" || !months[0].Partial {
		t.Fatalf("months: %+v %v", months, err)
	}
	if last := months[len(months)-1]; last.Month != "2026-09" {
		t.Fatalf("list should start when they joined: %s", last.Month)
	}
}

func TestMonthlyReportsSendOnceOnTheFirst(t *testing.T) {
	s, w, _ := reportWorld(t)
	ctx := context.Background()
	ownerSt, _ := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)
	// Someone tied to a branch doesn't get the whole restaurant's numbers.
	_, _ = w.member(t, rbac.KeyManager, primitive.NilObjectID, w.branch.ID)
	tick := s.clock(time.Date(2026, 12, 1, 6, 59, 0, 0, time.UTC))

	sent := func() int64 {
		n, _ := s.c("messages").CountDocuments(ctx, bson.M{"kind": "monthly_report"})
		return n
	}
	s.RunMonthlyReports(ctx)
	if sent() != 0 {
		t.Fatal("reports go out from 07:00")
	}
	tick(10 * time.Minute)
	s.RunMonthlyReports(ctx)
	if sent() != 1 {
		t.Fatalf("one owner should get it: %d", sent())
	}
	var m model.Message
	_ = s.c("messages").FindOne(ctx, bson.M{"kind": "monthly_report"}).Decode(&m)
	if m.To != ownerSt.Email {
		t.Fatalf("sent to %q", m.To)
	}
	tick(time.Hour)
	s.RunMonthlyReports(ctx)
	if sent() != 1 {
		t.Fatal("a month's report is sent once")
	}
	var kept model.MonthlyReport
	_ = s.c("reports").FindOne(ctx, bson.M{"month": "2026-11"}).Decode(&kept)
	if kept.SentAt == nil || kept.SentTo != 1 {
		t.Fatalf("kept report: sent %v to %d", kept.SentAt, kept.SentTo)
	}
}

func TestCSVCells(t *testing.T) {
	for in, want := range map[string]string{
		"Patio, back": `"Patio, back"`,
		`Say "hi"`:    `"Say ""hi"""`,
		"=SUM(A1)":    "'=SUM(A1)",
		"-2+3":        "'-2+3",
		"GH₵ 12.50":   "GH₵ 12.50",
	} {
		if got := csvCell(in); got != want {
			t.Errorf("csvCell(%q) = %q, want %q", in, got, want)
		}
	}
}
