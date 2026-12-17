package service

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/pdf"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type TopItem struct {
	Name    string `json:"name"`
	Qty     int    `json:"qty"`
	Revenue int64  `json:"revenue"`
}

type HourStat struct {
	Hour   int `json:"hour"`
	Orders int `json:"orders"`
}

type RatingBucket struct {
	Rating int `json:"rating"`
	Count  int `json:"count"`
}

type TagStat struct {
	Tag      string `json:"tag"`
	Positive int    `json:"positive"`
	Negative int    `json:"negative"`
	Total    int    `json:"total"`
}

type Analytics struct {
	From              time.Time `json:"from"`
	To                time.Time `json:"to"`
	BranchID          string    `json:"branchId,omitempty"`
	CanSeeAllBranches bool      `json:"canSeeAllBranches"`
	OrderCount        int       `json:"orderCount"`
	// Revenue is takings after refunds: GrossRevenue minus Refunds.
	Revenue              int64           `json:"revenue"`
	GrossRevenue         int64           `json:"grossRevenue"`
	Refunds              RefundTotals    `json:"refunds"`
	PrevOrderCount       int             `json:"prevOrderCount"`
	PrevRevenue          int64           `json:"prevRevenue"`
	SalesDeltaPct        float64         `json:"salesDeltaPct"`
	OrdersDeltaPct       float64         `json:"ordersDeltaPct"`
	TipTotal             int64           `json:"tipTotal"`
	TippedOrders         int             `json:"tippedOrders"`
	AverageOrderValue    float64         `json:"averageOrderValue"`
	ReturnRate           float64         `json:"returnRate"`
	ReturningGuests      int             `json:"returningGuests"`
	GuestsWithOrders     int             `json:"guestsWithOrders"`
	CouponIssued         int             `json:"couponIssued"`
	CouponRedeemed       int             `json:"couponRedeemed"`
	CouponRedemptionRate float64         `json:"couponRedemptionRate"`
	FeedbackCount        int             `json:"feedbackCount"`
	FeedbackAverage      float64         `json:"feedbackAverage"`
	FeedbackPrivate      int             `json:"feedbackPrivate"`
	RatingBreakdown      []RatingBucket  `json:"ratingBreakdown"`
	FeedbackTags         []TagStat       `json:"feedbackTags"`
	TopItems             []TopItem       `json:"topItems"`
	PeakHours            []HourStat      `json:"peakHours"`
	Series               []TrendPoint    `json:"series"`
	Granularity          string          `json:"granularity"`
	ByChannel            []BreakdownStat `json:"byChannel"`
	ByPayment            []BreakdownStat `json:"byPayment"`
	ByBranch             []BranchMetric  `json:"byBranch"`
}

// AnalyticsReport counts paid orders in [from, to).
// Return rate is guests with 2 or more paid orders divided by guests with at least one.
// Guests who never shared a number are not part of the rate.
// Coupon redemption is codes created in the window that are redeemed, divided by codes created in the window.
// Peak hours are the hour of day in the restaurant's timezone, always 24 values.
func (s *Service) AnalyticsReport(ctx context.Context, actor Actor, from, to time.Time, branchID primitive.ObjectID) (Analytics, error) {
	if err := actor.Need(rbac.AnalyticsView); err != nil {
		return Analytics{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return Analytics{}, err
	}
	if err := s.requirePlan(rest, model.PlanPro); err != nil {
		return Analytics{}, err
	}
	if to.IsZero() {
		to = s.now().Add(time.Second)
	}
	if from.IsZero() {
		from = to.Add(-30 * 24 * time.Hour)
	}
	if !to.After(from) {
		to = from.Add(24 * time.Hour)
	}
	effectiveBranch := actor.Branch(branchID)
	canSeeAll := actor.IsOwner() || actor.BranchID.IsZero()

	filter := bson.M{
		"restaurantId":  actor.RestaurantID,
		"paymentStatus": model.PayPaid,
		"createdAt":     bson.M{"$gte": from, "$lt": to},
	}
	if !effectiveBranch.IsZero() {
		filter["branchId"] = effectiveBranch
	}
	cur, err := s.c("orders").Find(ctx, filter)
	if err != nil {
		return Analytics{}, err
	}
	defer cur.Close(ctx)
	var orders []model.Order
	for cur.Next(ctx) {
		var o model.Order
		if err := cur.Decode(&o); err != nil {
			return Analytics{}, err
		}
		orders = append(orders, o)
	}
	if err := cur.Err(); err != nil {
		return Analytics{}, err
	}

	// Previous period paid orders for delta comparison.
	dur := to.Sub(from)
	prevFilter := bson.M{
		"restaurantId":  actor.RestaurantID,
		"paymentStatus": model.PayPaid,
		"createdAt":     bson.M{"$gte": from.Add(-dur), "$lt": from},
	}
	if !effectiveBranch.IsZero() {
		prevFilter["branchId"] = effectiveBranch
	}
	prevOrders, _ := listAll[model.Order](ctx, s.c("orders"), prevFilter, options.Find().SetLimit(2500))

	loc := locOf(rest.Timezone)
	out := Analytics{
		From:              from,
		To:                to,
		CanSeeAllBranches: canSeeAll,
		TopItems:          []TopItem{},
		PeakHours:         make([]HourStat, 24),
		ByBranch:          []BranchMetric{},
	}
	if !effectiveBranch.IsZero() {
		out.BranchID = effectiveBranch.Hex()
	}
	for _, po := range prevOrders {
		out.PrevOrderCount++
		out.PrevRevenue += po.Total
	}
	for i := range out.PeakHours {
		out.PeakHours[i].Hour = i
	}

	// Load visible branches for branch comparison when viewing all branches.
	branchMap := map[primitive.ObjectID]*BranchMetric{}
	if effectiveBranch.IsZero() && canSeeAll {
		branches, _ := listAll[model.Branch](ctx, s.c("branches"), bson.M{"restaurantId": actor.RestaurantID}, options.Find().SetSort(bson.D{{Key: "isPrimary", Value: -1}, {Key: "name", Value: 1}}))
		for _, b := range branches {
			branchMap[b.ID] = &BranchMetric{BranchID: b.ID.Hex(), BranchName: b.Name}
		}
	}

	visits := map[primitive.ObjectID]int{}
	items := map[string]*TopItem{}
	var revenue int64
	for _, o := range orders {
		out.OrderCount++
		revenue += o.Total
		if o.Tip > 0 {
			out.TipTotal += o.Tip
			out.TippedOrders++
		}
		out.PeakHours[o.CreatedAt.In(loc).Hour()].Orders++
		if !o.GuestProfileID.IsZero() {
			visits[o.GuestProfileID]++
		}
		if bm := branchMap[o.BranchID]; bm != nil {
			bm.PaidOrders++
			bm.GrossSales += o.Total
			bm.Tips += o.Tip
		}
		for _, ln := range o.Lines {
			it := items[ln.Name]
			if it == nil {
				it = &TopItem{Name: ln.Name}
				items[ln.Name] = it
			}
			it.Qty += ln.Qty
			it.Revenue += ln.LineTotal
		}
	}
	// Refunds count in the period they were given, against takings.
	out.GrossRevenue = revenue
	out.Refunds, _ = s.refundsIn(ctx, actor.RestaurantID, effectiveBranch, from, to)
	out.Revenue = revenue - out.Refunds.Amount
	prevRefunds, _ := s.refundsIn(ctx, actor.RestaurantID, effectiveBranch, from.Add(-dur), from)
	out.PrevRevenue -= prevRefunds.Amount
	if out.OrderCount > 0 {
		out.AverageOrderValue = float64(revenue) / float64(out.OrderCount)
	}
	out.SalesDeltaPct = computeDeltaPct(float64(out.Revenue), float64(out.PrevRevenue))
	out.OrdersDeltaPct = computeDeltaPct(float64(out.OrderCount), float64(out.PrevOrderCount))
	out.Series, out.Granularity = buildTrendSeries(orders, from, to, loc)
	out.ByChannel, out.ByPayment = summarizeBreakdowns(orders)
	if len(branchMap) > 0 {
		for _, bm := range branchMap {
			if bm.PaidOrders > 0 {
				bm.AverageOrderValue = float64(bm.GrossSales) / float64(bm.PaidOrders)
			}
			out.ByBranch = append(out.ByBranch, *bm)
		}
		sort.Slice(out.ByBranch, func(i, j int) bool {
			if out.ByBranch[i].GrossSales != out.ByBranch[j].GrossSales {
				return out.ByBranch[i].GrossSales > out.ByBranch[j].GrossSales
			}
			return out.ByBranch[i].BranchName < out.ByBranch[j].BranchName
		})
	}
	for _, n := range visits {
		out.GuestsWithOrders++
		if n >= 2 {
			out.ReturningGuests++
		}
	}
	if out.GuestsWithOrders > 0 {
		out.ReturnRate = float64(out.ReturningGuests) / float64(out.GuestsWithOrders)
	}
	for _, it := range items {
		out.TopItems = append(out.TopItems, *it)
	}
	sortTop(out.TopItems)
	if len(out.TopItems) > 8 {
		out.TopItems = out.TopItems[:8]
	}

	codes, err := s.codesInRange(ctx, actor.RestaurantID, from, to)
	if err != nil {
		return Analytics{}, err
	}
	out.CouponIssued = len(codes)
	for _, c := range codes {
		if c.Status == model.CouponRedeemed {
			out.CouponRedeemed++
		}
	}
	if out.CouponIssued > 0 {
		out.CouponRedemptionRate = float64(out.CouponRedeemed) / float64(out.CouponIssued)
	}

	fbFilter := bson.M{
		"restaurantId": actor.RestaurantID,
		"createdAt":    bson.M{"$gte": from, "$lt": to},
	}
	if b := actor.Branch(branchID); !b.IsZero() {
		fbFilter["branchId"] = b
	}
	fbRows, err := listAll[model.Feedback](ctx, s.c("feedback"), fbFilter)
	if err == nil {
		buckets := map[int]int{5: 0, 4: 0, 3: 0, 2: 0, 1: 0}
		tagMap := map[string]*TagStat{}
		ratingSum := 0
		for _, fb := range fbRows {
			out.FeedbackCount++
			ratingSum += fb.Rating
			if fb.Rating >= 1 && fb.Rating <= 5 {
				buckets[fb.Rating]++
			}
			if fb.Private || fb.Rating <= 3 {
				out.FeedbackPrivate++
			}
			for _, tag := range fb.Tags {
				st := tagMap[tag]
				if st == nil {
					st = &TagStat{Tag: tag}
					tagMap[tag] = st
				}
				st.Total++
				if fb.Rating >= 4 {
					st.Positive++
				} else {
					st.Negative++
				}
			}
		}
		if out.FeedbackCount > 0 {
			out.FeedbackAverage = float64(ratingSum) / float64(out.FeedbackCount)
		}
		out.RatingBreakdown = make([]RatingBucket, 0, 5)
		for r := 5; r >= 1; r-- {
			out.RatingBreakdown = append(out.RatingBreakdown, RatingBucket{Rating: r, Count: buckets[r]})
		}
		out.FeedbackTags = make([]TagStat, 0, len(tagMap))
		for _, st := range tagMap {
			out.FeedbackTags = append(out.FeedbackTags, *st)
		}
		for i := 1; i < len(out.FeedbackTags); i++ {
			j := i
			for j > 0 && out.FeedbackTags[j].Total > out.FeedbackTags[j-1].Total {
				out.FeedbackTags[j], out.FeedbackTags[j-1] = out.FeedbackTags[j-1], out.FeedbackTags[j]
				j--
			}
		}
	} else {
		out.RatingBreakdown = []RatingBucket{}
		out.FeedbackTags = []TagStat{}
	}
	return out, nil
}

func (s *Service) codesInRange(ctx context.Context, rest primitive.ObjectID, from, to time.Time) ([]model.CouponCode, error) {
	cur, err := s.c("coupon_codes").Find(ctx, bson.M{
		"restaurantId": rest,
		"createdAt":    bson.M{"$gte": from, "$lt": to},
	})
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	var out []model.CouponCode
	for cur.Next(ctx) {
		var c model.CouponCode
		if err := cur.Decode(&c); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, cur.Err()
}

func sortTop(items []TopItem) {
	for i := 1; i < len(items); i++ {
		j := i
		for j > 0 && (items[j].Qty > items[j-1].Qty || (items[j].Qty == items[j-1].Qty && items[j].Revenue > items[j-1].Revenue)) {
			items[j], items[j-1] = items[j-1], items[j]
			j--
		}
	}
}

type Statement struct {
	Rows     []pdf.StatementRow
	Subtotal int64
	Discount int64
	Service  int64
	Tax      int64
	Tip      int64
	Refunded int64
	Total    int64
}

// csvCell quotes a value for CSV, and stops spreadsheets running a value
// that starts like a formula (=, +, -, @) by prefixing an apostrophe.
// Amounts on statements are never negative, so none is changed.
func csvCell(v string) string {
	if v != "" && strings.ContainsRune("=+-@\t\r", rune(v[0])) {
		v = "'" + v
	}
	if strings.ContainsAny(v, ",\"\n\r") {
		v = `"` + strings.ReplaceAll(v, `"`, `""`) + `"`
	}
	return v
}

func (s *Service) Statement(ctx context.Context, actor Actor, from, to time.Time) (Statement, []model.Receipt, error) {
	return s.StatementForBranch(ctx, actor, from, to, primitive.NilObjectID)
}

func (s *Service) StatementForBranch(ctx context.Context, actor Actor, from, to time.Time, branchID primitive.ObjectID) (Statement, []model.Receipt, error) {
	if err := actor.Need(rbac.ReceiptsStatements); err != nil {
		return Statement{}, nil, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return Statement{}, nil, err
	}
	if err := s.requirePlan(rest, model.PlanPro); err != nil {
		return Statement{}, nil, err
	}
	filter := bson.M{
		"restaurantId": actor.RestaurantID,
		"createdAt":    bson.M{"$gte": from, "$lt": to},
	}
	if b := actor.Branch(branchID); !b.IsZero() {
		filter["branchId"] = b
	}
	cur, err := s.c("receipts").Find(ctx, filter)
	if err != nil {
		return Statement{}, nil, err
	}
	defer cur.Close(ctx)
	var st Statement
	var recs []model.Receipt
	for cur.Next(ctx) {
		var r model.Receipt
		if err := cur.Decode(&r); err != nil {
			return Statement{}, nil, err
		}
		recs = append(recs, r)
		st.Rows = append(st.Rows, pdf.StatementRow{
			Number: r.Number, When: r.CreatedAt.UTC().Format("02 Jan 15:04"),
			Table: r.TableLabel, Method: r.PaymentMethod, Discount: r.Discount, Tip: r.Tip, Refunded: r.RefundedAmount, Total: r.Total,
		})
		st.Refunded += r.RefundedAmount
		st.Subtotal += r.Subtotal
		st.Discount += r.Discount
		st.Service += r.ServiceCharge
		st.Tax += r.Tax
		st.Tip += r.Tip
		st.Total += r.Total
	}
	if st.Rows == nil {
		st.Rows = []pdf.StatementRow{}
	}
	if recs == nil {
		recs = []model.Receipt{}
	}
	return st, recs, cur.Err()
}

func (s *Service) StatementPDF(ctx context.Context, actor Actor, from, to time.Time) ([]byte, error) {
	return s.StatementPDFForBranch(ctx, actor, from, to, primitive.NilObjectID)
}

func (s *Service) StatementPDFForBranch(ctx context.Context, actor Actor, from, to time.Time, branchID primitive.ObjectID) ([]byte, error) {
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return nil, err
	}
	st, _, err := s.StatementForBranch(ctx, actor, from, to, branchID)
	if err != nil {
		return nil, err
	}
	return pdf.RenderStatement(s.Cfg.FontDir, rest.Name, from.UTC().Format("02 Jan 2006"), to.UTC().Format("02 Jan 2006"), rest.Currency, st.Rows, pdf.StatementRow{Discount: st.Discount, Tip: st.Tip, Refunded: st.Refunded, Total: st.Total})
}

func (s *Service) StatementCSV(ctx context.Context, actor Actor, from, to time.Time) (string, error) {
	return s.StatementCSVForBranch(ctx, actor, from, to, primitive.NilObjectID)
}

func (s *Service) StatementCSVForBranch(ctx context.Context, actor Actor, from, to time.Time, branchID primitive.ObjectID) (string, error) {
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return "", err
	}
	st, _, err := s.StatementForBranch(ctx, actor, from, to, branchID)
	if err != nil {
		return "", err
	}
	b := "receipt,when,table,method,discount,tip,refunded,total\n"
	for _, row := range st.Rows {
		b += csvCell(row.Number) + "," + csvCell(row.When) + "," + csvCell(row.Table) + "," + csvCell(row.Method) + "," + csvCell(money.Format(row.Discount, rest.Currency)) + "," + csvCell(money.Format(row.Tip, rest.Currency)) + "," + csvCell(money.Format(row.Refunded, rest.Currency)) + "," + csvCell(money.Format(row.Total, rest.Currency)) + "\n"
	}
	b += ",,,,," + csvCell(money.Format(st.Tip, rest.Currency)) + "," + csvCell(money.Format(st.Refunded, rest.Currency)) + "," + csvCell(money.Format(st.Total, rest.Currency)) + "\n"
	return b, nil
}
