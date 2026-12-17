package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/pdf"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Monthly reports: one calendar month in the restaurant's time zone. Each
// finished month is built once, stored and emailed on the 1st, so the
// numbers people were sent are the numbers they see later. Refunds count in
// the month they were given. Pro reports add branch, guest and rider detail.

const (
	reportMonths   = 24 // how far back the dashboard lists
	reportSendHour = 7  // local hour on the 1st when reports go out
	topItemsInRpt  = 10
)

var weekdayNames = []string{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"}

// reportMonthBounds is the month's start and end in the restaurant's time zone.
func reportMonthBounds(month string, loc *time.Location) (time.Time, time.Time, error) {
	t, err := time.ParseInLocation("2006-01", month, loc)
	if err != nil {
		return time.Time{}, time.Time{}, E(400, "Choose a month like 2026-11.")
	}
	from := time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, loc)
	return from, from.AddDate(0, 1, 0), nil
}

func monthKey(t time.Time) string { return t.Format("2006-01") }

// MonthLabel is a month for people, e.g. "November 2026".
func MonthLabel(month string) string {
	t, err := time.Parse("2006-01", month)
	if err != nil {
		return month
	}
	return t.Format("January 2006")
}

func pct(curr, prev int64) float64 {
	if prev == 0 {
		return 0
	}
	return math.Round(float64(curr-prev)/float64(prev)*1000) / 10
}

// salesBetween totals paid orders and refunds in a period, without loading
// every order: used for the previous month.
func (s *Service) salesBetween(ctx context.Context, restID, branchID primitive.ObjectID, from, to time.Time) (model.ReportSales, error) {
	match := bson.M{"restaurantId": restID, "paymentStatus": model.PayPaid, "createdAt": bson.M{"$gte": from, "$lt": to}}
	if !branchID.IsZero() {
		match["branchId"] = branchID
	}
	cur, err := s.c("orders").Aggregate(ctx, mongo.Pipeline{
		{{Key: "$match", Value: match}},
		{{Key: "$group", Value: bson.M{"_id": nil, "orders": bson.M{"$sum": 1}, "gross": bson.M{"$sum": "$total"}}}},
	})
	if err != nil {
		return model.ReportSales{}, err
	}
	defer cur.Close(ctx)
	var out model.ReportSales
	if cur.Next(ctx) {
		var row struct {
			Orders int   `bson:"orders"`
			Gross  int64 `bson:"gross"`
		}
		if err := cur.Decode(&row); err != nil {
			return out, err
		}
		out.Orders, out.Gross = row.Orders, row.Gross
	}
	refunds, err := s.refundsIn(ctx, restID, branchID, from, to)
	if err != nil {
		return out, err
	}
	out.Refunds, out.RefundCount = refunds.Amount, refunds.Count
	out.Net = out.Gross - out.Refunds
	if out.Orders > 0 {
		out.AverageOrder = out.Gross / int64(out.Orders)
	}
	return out, cur.Err()
}

// BuildMonthlyReport works out a month's report from orders, refunds,
// guests, coupons and feedback. It reads every order in the month.
func (s *Service) BuildMonthlyReport(ctx context.Context, rest model.Restaurant, branchID primitive.ObjectID, month string) (model.MonthlyReport, error) {
	loc := locOf(rest.Timezone)
	from, to, err := reportMonthBounds(month, loc)
	if err != nil {
		return model.MonthlyReport{}, err
	}
	r := model.MonthlyReport{
		ID: primitive.NewObjectID(), RestaurantID: rest.ID, BranchID: branchID, Month: month,
		From: from.UTC(), To: to.UTC(), RestaurantName: rest.Name, Currency: rest.Currency, Timezone: rest.Timezone,
		Detailed: model.PlanAtLeast(rest.Plan, model.PlanPro), GeneratedAt: s.now(),
		ByType: []model.ReportSlice{}, ByPayment: []model.ReportSlice{}, TopItems: []model.ReportSlice{},
	}
	branchNames := map[primitive.ObjectID]string{}
	branches, _ := listAll[model.Branch](ctx, s.c("branches"), bson.M{"restaurantId": rest.ID})
	for _, b := range branches {
		branchNames[b.ID] = b.Name
	}
	if !branchID.IsZero() {
		r.BranchName = branchNames[branchID]
	}

	match := bson.M{"restaurantId": rest.ID, "paymentStatus": model.PayPaid, "createdAt": bson.M{"$gte": from, "$lt": to}}
	if !branchID.IsZero() {
		match["branchId"] = branchID
	}
	cur, err := s.c("orders").Find(ctx, match, options.Find().SetProjection(bson.M{
		"accessHash": 0, "splits": 0, "lines.modifiers": 0, "lines.photoUrl": 0,
	}))
	if err != nil {
		return r, err
	}
	defer cur.Close(ctx)

	byType := map[string]*model.ReportSlice{}
	byPay := map[string]*model.ReportSlice{}
	byBranch := map[primitive.ObjectID]*model.ReportSlice{}
	items := map[string]*model.ReportSlice{}
	riders := map[string]*model.ReportSlice{}
	weekdays := make([]model.ReportSlice, 7)
	for i := range weekdays {
		weekdays[i] = model.ReportSlice{Key: fmt.Sprint(i), Label: weekdayNames[i]}
	}
	hours := make([]model.ReportSlice, 24)
	for i := range hours {
		hours[i] = model.ReportSlice{Key: fmt.Sprint(i), Label: fmt.Sprintf("%02d:00", i)}
	}
	days := []model.ReportSlice{}
	dayIdx := map[string]int{}
	for d := from; d.Before(to); d = d.AddDate(0, 0, 1) {
		dayIdx[d.Format("2006-01-02")] = len(days)
		days = append(days, model.ReportSlice{Key: d.Format("2006-01-02"), Label: d.Format("2 Jan")})
	}
	guests := map[primitive.ObjectID]bool{}
	var deliveryMinutes, deliveryTimed int
	var deliveryKm float64

	add := func(m map[string]*model.ReportSlice, key, label string, orders int, sales int64) {
		sl := m[key]
		if sl == nil {
			sl = &model.ReportSlice{Key: key, Label: label}
			m[key] = sl
		}
		sl.Orders += orders
		sl.Sales += sales
	}
	for cur.Next(ctx) {
		var o model.Order
		if err := cur.Decode(&o); err != nil {
			return r, err
		}
		sa := &r.Sales
		sa.Orders++
		sa.Gross += o.Total
		sa.Tips += o.Tip
		sa.Discounts += o.Discount
		sa.Tax += o.Tax
		sa.ServiceCharge += o.ServiceCharge
		typ := o.OrderType()
		label := map[string]string{model.OrderTypeDineIn: "Dine-in", model.OrderTypePickup: "Pickup", model.OrderTypeDelivery: "Delivery"}[typ]
		add(byType, typ, label, 1, o.Total)
		pk, pl := normalizePaymentKind(o.PaymentMethod)
		add(byPay, pk, pl, 1, o.Total)
		if r.Detailed && branchID.IsZero() {
			sl := byBranch[o.BranchID]
			if sl == nil {
				sl = &model.ReportSlice{Key: o.BranchID.Hex(), Label: firstNonBlank(branchNames[o.BranchID], "Branch")}
				byBranch[o.BranchID] = sl
			}
			sl.Orders++
			sl.Sales += o.Total
		}
		local := o.CreatedAt.In(loc)
		wd := (int(local.Weekday()) + 6) % 7
		weekdays[wd].Orders++
		weekdays[wd].Sales += o.Total
		hours[local.Hour()].Orders++
		hours[local.Hour()].Sales += o.Total
		if i, ok := dayIdx[local.Format("2006-01-02")]; ok {
			days[i].Orders++
			days[i].Sales += o.Total
		}
		for _, ln := range o.Lines {
			add(items, ln.Name, ln.Name, ln.Qty, ln.LineTotal)
		}
		if !o.GuestProfileID.IsZero() {
			guests[o.GuestProfileID] = true
		}
		if typ == model.OrderTypeDelivery && o.Fulfilment != nil {
			f := o.Fulfilment
			r.Delivery.Count++
			r.Delivery.Fees += f.DeliveryFee
			sa.DeliveryFees += f.DeliveryFee
			deliveryKm += f.DistanceKm
			if o.PaidAt != nil && f.CompletedAt != nil && f.CompletedAt.After(*o.PaidAt) {
				deliveryMinutes += int(f.CompletedAt.Sub(*o.PaidAt).Minutes())
				deliveryTimed++
			}
			if r.Detailed && f.RiderName != "" {
				add(riders, f.RiderName, f.RiderName, 1, f.DeliveryFee)
			}
		}
	}
	if err := cur.Err(); err != nil {
		return r, err
	}

	// Money.
	refunds, err := s.refundsIn(ctx, rest.ID, branchID, from, to)
	if err != nil {
		return r, err
	}
	r.Sales.Refunds, r.Sales.RefundCount = refunds.Amount, refunds.Count
	r.Sales.Net = r.Sales.Gross - r.Sales.Refunds
	if r.Sales.Orders > 0 {
		r.Sales.AverageOrder = r.Sales.Gross / int64(r.Sales.Orders)
	}
	prevFrom := from.AddDate(0, -1, 0)
	if r.Prev, err = s.salesBetween(ctx, rest.ID, branchID, prevFrom, from); err != nil {
		return r, err
	}

	// Breakdowns, largest first.
	r.ByType, r.ByPayment = sortedSlices(byType, false), sortedSlices(byPay, false)
	r.TopItems = sortedSlices(items, true)
	if len(r.TopItems) > topItemsInRpt {
		r.TopItems = r.TopItems[:topItemsInRpt]
	}
	if len(byBranch) > 1 {
		// Branch sales are before refunds; refunds are shown in the total.
		for _, sl := range byBranch {
			r.ByBranch = append(r.ByBranch, *sl)
		}
		sort.Slice(r.ByBranch, func(i, j int) bool { return r.ByBranch[i].Sales > r.ByBranch[j].Sales })
	}
	r.Weekdays, r.Hours, r.Days = weekdays, hours, days
	if r.Delivery.Count > 0 {
		r.Delivery.AverageKm = math.Round(deliveryKm/float64(r.Delivery.Count)*10) / 10
	}
	if deliveryTimed > 0 {
		r.Delivery.AverageMinutes = deliveryMinutes / deliveryTimed
	}
	if len(riders) > 0 {
		r.Delivery.Riders = sortedSlices(riders, false)
	}

	// Coupons created this month, and how many were used.
	codes, err := s.codesInRange(ctx, rest.ID, from, to)
	if err != nil {
		return r, err
	}
	r.Coupons.Issued = len(codes)
	for _, c := range codes {
		if c.Status == model.CouponRedeemed {
			r.Coupons.Redeemed++
		}
	}
	r.Coupons.Discount = r.Sales.Discounts

	// Feedback.
	fbMatch := bson.M{"restaurantId": rest.ID, "createdAt": bson.M{"$gte": from, "$lt": to}}
	if !branchID.IsZero() {
		fbMatch["branchId"] = branchID
	}
	fcur, err := s.c("feedback").Aggregate(ctx, mongo.Pipeline{
		{{Key: "$match", Value: fbMatch}},
		{{Key: "$group", Value: bson.M{"_id": nil, "count": bson.M{"$sum": 1}, "avg": bson.M{"$avg": "$rating"},
			"low": bson.M{"$sum": bson.M{"$cond": bson.A{bson.M{"$lte": bson.A{"$rating", 2}}, 1, 0}}}}}},
	})
	if err == nil {
		if fcur.Next(ctx) {
			var row struct {
				Count int     `bson:"count"`
				Avg   float64 `bson:"avg"`
				Low   int     `bson:"low"`
			}
			if fcur.Decode(&row) == nil {
				r.Feedback = model.ReportFeedback{Count: row.Count, Average: math.Round(row.Avg*10) / 10, Low: row.Low}
			}
		}
		fcur.Close(ctx)
	}

	// Guests (Pro): who left a number, and whether they were new this month.
	if r.Detailed && len(guests) > 0 {
		ids := make([]primitive.ObjectID, 0, len(guests))
		for id := range guests {
			ids = append(ids, id)
		}
		r.Guests.Identified = len(ids)
		n, _ := s.c("guest_profiles").CountDocuments(ctx, bson.M{"_id": bson.M{"$in": ids}, "createdAt": bson.M{"$gte": from}})
		r.Guests.New = int(n)
		r.Guests.Returning = r.Guests.Identified - r.Guests.New
	}
	return r, nil
}

func sortedSlices(m map[string]*model.ReportSlice, byQty bool) []model.ReportSlice {
	out := make([]model.ReportSlice, 0, len(m))
	for _, sl := range m {
		out = append(out, *sl)
	}
	sort.Slice(out, func(i, j int) bool {
		if byQty && out[i].Orders != out[j].Orders {
			return out[i].Orders > out[j].Orders
		}
		if out[i].Sales != out[j].Sales {
			return out[i].Sales > out[j].Sales
		}
		return out[i].Label < out[j].Label
	})
	return out
}

// storedReport loads a kept report.
func (s *Service) storedReport(ctx context.Context, restID, branchID primitive.ObjectID, month string) (model.MonthlyReport, bool) {
	filter := bson.M{"restaurantId": restID, "month": month}
	if branchID.IsZero() {
		filter["branchId"] = bson.M{"$exists": false}
	} else {
		filter["branchId"] = branchID
	}
	var r model.MonthlyReport
	if err := s.c("reports").FindOne(ctx, filter).Decode(&r); err != nil {
		return r, false
	}
	return r, true
}

// keepReport stores a finished month's report. If two requests build the
// same month at once, the first one stored wins.
func (s *Service) keepReport(ctx context.Context, r model.MonthlyReport) model.MonthlyReport {
	if _, err := s.c("reports").InsertOne(ctx, r); err != nil {
		if mongo.IsDuplicateKeyError(err) {
			if kept, ok := s.storedReport(ctx, r.RestaurantID, r.BranchID, r.Month); ok {
				return kept
			}
		}
		log.Printf("report store %s: %v", r.Month, err)
	}
	return r
}

// reportFor returns a month's report: stored if the month is over, built
// live (and not stored) for the month in progress.
func (s *Service) reportFor(ctx context.Context, rest model.Restaurant, branchID primitive.ObjectID, month string) (model.MonthlyReport, error) {
	loc := locOf(rest.Timezone)
	from, _, err := reportMonthBounds(month, loc)
	if err != nil {
		return model.MonthlyReport{}, err
	}
	nowLocal := s.now().In(loc)
	thisMonth := time.Date(nowLocal.Year(), nowLocal.Month(), 1, 0, 0, 0, 0, loc)
	created := rest.CreatedAt.In(loc)
	firstMonth := time.Date(created.Year(), created.Month(), 1, 0, 0, 0, 0, loc)
	switch {
	case from.After(thisMonth):
		return model.MonthlyReport{}, E(400, "That month hasn't started yet.")
	case !rest.CreatedAt.IsZero() && from.Before(firstMonth):
		return model.MonthlyReport{}, E(404, "There's no report from before you joined Nibbl.")
	case from.Equal(thisMonth):
		r, err := s.BuildMonthlyReport(ctx, rest, branchID, month)
		r.Partial = true
		return r, err
	}
	if kept, ok := s.storedReport(ctx, rest.ID, branchID, month); ok {
		return kept, nil
	}
	r, err := s.BuildMonthlyReport(ctx, rest, branchID, month)
	if err != nil {
		return r, err
	}
	return s.keepReport(ctx, r), nil
}

// needReports checks the actor may read reports.
func needReports(actor Actor) error {
	return actor.NeedAny(rbac.AnalyticsView, rbac.ReceiptsStatements)
}

// Report is a month's report for the dashboard. Branch-bound staff only
// ever see their branch.
func (s *Service) Report(ctx context.Context, actor Actor, month string, branchID primitive.ObjectID) (model.MonthlyReport, error) {
	if err := needReports(actor); err != nil {
		return model.MonthlyReport{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.MonthlyReport{}, err
	}
	return s.reportFor(ctx, rest, actor.Branch(branchID), month)
}

// ReportMonth is one month in the reports list.
type ReportMonth struct {
	Month   string     `json:"month"`
	Label   string     `json:"label"`
	Partial bool       `json:"partial"`
	Ready   bool       `json:"ready"`
	Net     int64      `json:"net"`
	Orders  int        `json:"orders"`
	SentAt  *time.Time `json:"sentAt,omitempty"`
}

// ReportMonths lists the months with reports, newest first.
func (s *Service) ReportMonths(ctx context.Context, actor Actor, branchID primitive.ObjectID) ([]ReportMonth, error) {
	if err := needReports(actor); err != nil {
		return nil, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return nil, err
	}
	b := actor.Branch(branchID)
	loc := locOf(rest.Timezone)
	now := s.now().In(loc)
	cur := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, loc)
	first := cur.AddDate(0, -(reportMonths - 1), 0)
	if !rest.CreatedAt.IsZero() {
		c := rest.CreatedAt.In(loc)
		if joined := time.Date(c.Year(), c.Month(), 1, 0, 0, 0, 0, loc); joined.After(first) {
			first = joined
		}
	}
	filter := bson.M{"restaurantId": rest.ID}
	if b.IsZero() {
		filter["branchId"] = bson.M{"$exists": false}
	} else {
		filter["branchId"] = b
	}
	stored, _ := listAll[model.MonthlyReport](ctx, s.c("reports"), filter,
		options.Find().SetProjection(bson.M{"month": 1, "sales": 1, "sentAt": 1}).SetLimit(reportMonths+1))
	kept := map[string]model.MonthlyReport{}
	for _, r := range stored {
		kept[r.Month] = r
	}
	out := []ReportMonth{}
	for m := cur; !m.Before(first); m = m.AddDate(0, -1, 0) {
		key := monthKey(m)
		rm := ReportMonth{Month: key, Label: MonthLabel(key), Partial: m.Equal(cur)}
		if r, ok := kept[key]; ok {
			rm.Ready, rm.Net, rm.Orders, rm.SentAt = true, r.Sales.Net, r.Sales.Orders, r.SentAt
		}
		out = append(out, rm)
	}
	return out, nil
}

// ReportPDF renders a month's report as a PDF.
func (s *Service) ReportPDF(ctx context.Context, actor Actor, month string, branchID primitive.ObjectID) ([]byte, string, error) {
	r, err := s.Report(ctx, actor, month, branchID)
	if err != nil {
		return nil, "", err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return nil, "", err
	}
	b, err := s.renderReport(ctx, rest, r)
	return b, reportFilename(r), err
}

func (s *Service) renderReport(ctx context.Context, rest model.Restaurant, r model.MonthlyReport) ([]byte, error) {
	logo := s.receiptLogo(ctx, model.Receipt{LogoKey: rest.LogoKey})
	return pdf.RenderMonthlyReport(s.Cfg.FontDir, s.Cfg.BrandDir, r, logo)
}

func reportFilename(r model.MonthlyReport) string {
	name := Slugify(r.RestaurantName)
	if r.BranchName != "" {
		name += "-" + Slugify(r.BranchName)
	}
	return fmt.Sprintf("%s-report-%s.pdf", firstNonBlank(name, "nibbl"), r.Month)
}

// EmailReport sends a month's report to the person asking for it.
func (s *Service) EmailReport(ctx context.Context, actor Actor, month string, branchID primitive.ObjectID) (string, error) {
	r, err := s.Report(ctx, actor, month, branchID)
	if err != nil {
		return "", err
	}
	st, err := s.staffByID(ctx, actor.StaffID)
	if err != nil {
		return "", err
	}
	if !st.EmailVerified {
		return "", E(409, "Confirm your email first, then we can send reports to it.")
	}
	recent, _ := s.c("messages").CountDocuments(ctx, bson.M{"to": st.Email, "kind": "monthly_report", "createdAt": bson.M{"$gt": s.now().Add(-time.Minute)}})
	if recent > 0 {
		return "", E(429, "We just sent a report. Wait a minute before sending another.")
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return "", err
	}
	if err := s.sendReport(ctx, rest, r, st); err != nil {
		return "", err
	}
	return st.Email, nil
}

// sendReport emails a report, with its PDF, to one person.
func (s *Service) sendReport(ctx context.Context, rest model.Restaurant, r model.MonthlyReport, st model.Staff) error {
	file, err := s.renderReport(ctx, rest, r)
	if err != nil {
		return err
	}
	m := s.brand().MonthlyReport(person(st), reportSummary(r), s.Cfg.AppBaseURL+"/dashboard/reports?month="+r.Month)
	m.Attachments = []messaging.Attachment{{Filename: reportFilename(r), Content: file}}
	return s.sendEmail(ctx, st, m, "report-"+r.Month+"-"+r.BranchID.Hex()+"-"+primitive.NewObjectID().Hex())
}

// reportSummary is the part of a report shown in the email.
func reportSummary(r model.MonthlyReport) messaging.ReportSummary {
	sum := messaging.ReportSummary{
		Restaurant: r.RestaurantName, Branch: r.BranchName, Month: MonthLabel(r.Month), Partial: r.Partial,
		Net: money.Format(r.Sales.Net, r.Currency), Orders: r.Sales.Orders,
		AverageOrder: money.Format(r.Sales.AverageOrder, r.Currency),
		NetChange:    pct(r.Sales.Net, r.Prev.Net), OrdersChange: pct(int64(r.Sales.Orders), int64(r.Prev.Orders)),
		HadPrevious: r.Prev.Orders > 0 && !r.Partial,
	}
	if r.Sales.Refunds > 0 {
		sum.Refunds = money.Format(r.Sales.Refunds, r.Currency)
	}
	if len(r.TopItems) > 0 {
		sum.TopDish = r.TopItems[0].Label
	}
	best := -1
	for i, d := range r.Weekdays {
		if d.Orders > 0 && (best < 0 || d.Sales > r.Weekdays[best].Sales) {
			best = i
		}
	}
	if best >= 0 {
		sum.BusiestDay = r.Weekdays[best].Label
	}
	if r.Feedback.Count > 0 {
		sum.Rating = fmt.Sprintf("%.1f from %d ratings", r.Feedback.Average, r.Feedback.Count)
	}
	return sum
}

// reportRecipients are people who see the whole restaurant's numbers:
// active, confirmed, not tied to one branch, and allowed to read reports.
func (s *Service) reportRecipients(ctx context.Context, restID primitive.ObjectID) []model.Staff {
	staff, err := listAll[model.Staff](ctx, s.c("staff"), bson.M{
		"restaurantId": restID, "active": true, "emailVerified": true,
		"invitePending": bson.M{"$ne": true}, "branchId": bson.M{"$exists": false},
	})
	if err != nil {
		return nil
	}
	var out []model.Staff
	for _, st := range staff {
		if st.Role == rbac.KeyOwner {
			out = append(out, st)
			continue
		}
		if perms, err := s.PermissionsFor(ctx, st); err == nil && perms.HasAny(rbac.AnalyticsView, rbac.ReceiptsStatements) {
			out = append(out, st)
		}
	}
	return out
}

// RunMonthlyReports sends last month's report to each restaurant once, from
// 07:00 on the 1st in its own time zone. Safe to run often and on several
// API instances: each restaurant is claimed before its report goes out.
func (s *Service) RunMonthlyReports(ctx context.Context) {
	cur, err := s.c("restaurants").Find(ctx, bson.M{}, options.Find().SetProjection(bson.M{
		"_id": 1, "timezone": 1, "reportSentFor": 1, "createdAt": 1,
	}))
	if err != nil {
		return
	}
	defer cur.Close(ctx)
	for cur.Next(ctx) {
		var rest model.Restaurant
		if cur.Decode(&rest) != nil {
			continue
		}
		loc := locOf(rest.Timezone)
		now := s.now().In(loc)
		thisMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, loc)
		if now.Before(thisMonth.Add(reportSendHour * time.Hour)) {
			continue // not yet 07:00 on the 1st
		}
		month := monthKey(thisMonth.AddDate(0, -1, 0))
		if rest.ReportSentFor >= month || (!rest.CreatedAt.IsZero() && !rest.CreatedAt.Before(thisMonth)) {
			continue // done, or the restaurant joined this month
		}
		res, err := s.c("restaurants").UpdateOne(ctx,
			bson.M{"_id": rest.ID, "reportSentFor": bson.M{"$not": bson.M{"$gte": month}}},
			bson.M{"$set": bson.M{"reportSentFor": month}})
		if err != nil || res.ModifiedCount == 0 {
			continue // someone else took it
		}
		if err := s.sendMonthlyReport(ctx, rest.ID, month); err != nil {
			log.Printf("monthly report %s %s: %v", rest.ID.Hex(), month, err)
			// Try again next time round.
			_, _ = s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": bson.M{"reportSentFor": rest.ReportSentFor}})
		}
	}
}

func (s *Service) sendMonthlyReport(ctx context.Context, restID primitive.ObjectID, month string) error {
	rest, err := s.restaurant(ctx, restID)
	if err != nil {
		return err
	}
	r, err := s.reportFor(ctx, rest, primitive.NilObjectID, month)
	if err != nil {
		return err
	}
	if r.Sales.Orders == 0 && r.Prev.Orders == 0 {
		return nil // nothing to say: don't email a quiet account
	}
	sent := 0
	var errs []string
	for _, st := range s.reportRecipients(ctx, rest.ID) {
		if err := s.sendReport(ctx, rest, r, st); err != nil {
			errs = append(errs, err.Error())
			continue
		}
		sent++
	}
	if sent == 0 && len(errs) > 0 {
		return errors.New(strings.Join(errs, "; "))
	}
	now := s.now()
	_, _ = s.c("reports").UpdateByID(ctx, r.ID, bson.M{"$set": bson.M{"sentAt": now, "sentTo": sent}})
	return nil
}
