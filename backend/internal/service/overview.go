package service

import (
	"context"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type TrendPoint struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Revenue int64  `json:"revenue"`
	Orders  int    `json:"orders"`
}

type BreakdownStat struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Orders  int    `json:"orders"`
	Revenue int64  `json:"revenue"`
}

type BranchMetric struct {
	BranchID          string  `json:"branchId"`
	BranchName        string  `json:"branchName"`
	PaidOrders        int     `json:"paidOrders"`
	GrossSales        int64   `json:"grossSales"`
	Tips              int64   `json:"tips"`
	AverageOrderValue float64 `json:"averageOrderValue"`
	UnpaidBalance     int64   `json:"unpaidBalance"`
	OccupiedTables    int     `json:"occupiedTables"`
	TotalTables       int     `json:"totalTables"`
	OpenCalls         int     `json:"openCalls"`
	FeedbackAverage   float64 `json:"feedbackAverage"`
	OpenLowFeedback   int     `json:"openLowFeedback"`
}

type OverviewSales struct {
	GrossSales int64 `json:"grossSales"`
	NetSales   int64 `json:"netSales"`
	// Refunds given in the period, counted when refunded.
	Refunds           RefundTotals `json:"refunds"`
	Discounts         int64        `json:"discounts"`
	ServiceCharge     int64        `json:"serviceCharge"`
	Tax               int64        `json:"tax"`
	Tips              int64        `json:"tips"`
	PaidOrders        int          `json:"paidOrders"`
	UnpaidOrders      int          `json:"unpaidOrders"`
	UnpaidBalance     int64        `json:"unpaidBalance"`
	CancelledOrders   int          `json:"cancelledOrders"`
	AverageOrderValue float64      `json:"averageOrderValue"`
	PrevGrossSales    int64        `json:"prevGrossSales"`
	PrevPaidOrders    int          `json:"prevPaidOrders"`
	SalesDeltaPct     float64      `json:"salesDeltaPct"`
	OrdersDeltaPct    float64      `json:"ordersDeltaPct"`
}

type OverviewPulse struct {
	ActiveOrders    int `json:"activeOrders"`
	PreparingOrders int `json:"preparingOrders"`
	ReadyOrders     int `json:"readyOrders"`
	LateOrders      int `json:"lateOrders"`
	OccupiedTables  int `json:"occupiedTables"`
	TotalTables     int `json:"totalTables"`
	OpenCalls       int `json:"openCalls"`
	OpenLowFeedback int `json:"openLowFeedback"`
	WalkInActive    int `json:"walkInActive"`
}

type BusinessOverviewResponse struct {
	Scope             string          `json:"scope"` // "overall" | "branch"
	BranchID          string          `json:"branchId,omitempty"`
	BranchName        string          `json:"branchName,omitempty"`
	CanSeeAllBranches bool            `json:"canSeeAllBranches"`
	Currency          string          `json:"currency"`
	From              time.Time       `json:"from"`
	To                time.Time       `json:"to"`
	Sales             OverviewSales   `json:"sales"`
	Series            []TrendPoint    `json:"series"`
	Granularity       string          `json:"granularity"` // "hour" | "day"
	ByBranch          []BranchMetric  `json:"byBranch"`
	ByChannel         []BreakdownStat `json:"byChannel"`
	ByPayment         []BreakdownStat `json:"byPayment"`
	TopItems          []TopItem       `json:"topItems"`
	Pulse             OverviewPulse   `json:"pulse"`
}

type OrderStatsResponse struct {
	BranchID          string          `json:"branchId,omitempty"`
	CanSeeAllBranches bool            `json:"canSeeAllBranches"`
	Currency          string          `json:"currency"`
	From              time.Time       `json:"from"`
	To                time.Time       `json:"to"`
	TotalOrders       int             `json:"totalOrders"`
	PaidOrders        int             `json:"paidOrders"`
	UnpaidOrders      int             `json:"unpaidOrders"`
	UnpaidBalance     int64           `json:"unpaidBalance"`
	GrossSales        int64           `json:"grossSales"`
	Tips              int64           `json:"tips"`
	AverageOrderValue float64         `json:"averageOrderValue"`
	ActiveInKitchen   int             `json:"activeInKitchen"`
	ByChannel         []BreakdownStat `json:"byChannel"`
}

func normalizeOrderChannel(raw string) (string, string) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "dine_in":
		return "dine_in", "POS Dine-in"
	case "walk_in":
		return "walk_in", "Walk-in"
	case "phone":
		return "phone", "Phone order"
	case "online":
		return "online", "Online ordering"
	default:
		return "qr", "QR Table"
	}
}

func normalizePaymentKind(raw string) (string, string) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "mobile_money", "momo":
		return "mobile_money", "Mobile Money"
	case "card":
		return "card", "Card"
	case "cash":
		return "cash", "Cash"
	case "counter":
		return "counter", "Counter"
	case "coupon":
		return "coupon", "Coupon"
	default:
		return "other", "Other"
	}
}

func computeDeltaPct(curr, prev float64) float64 {
	if prev <= 0 {
		if curr > 0 {
			return 100
		}
		return 0
	}
	return math.Round(((curr-prev)/prev)*1000) / 10
}

// buildTrendSeries aggregates paid orders into hourly buckets (when <= 36h) or daily buckets in loc.
func buildTrendSeries(orders []model.Order, from, to time.Time, loc *time.Location) ([]TrendPoint, string) {
	dur := to.Sub(from)
	if dur <= 36*time.Hour {
		start := from.In(loc)
		start = time.Date(start.Year(), start.Month(), start.Day(), start.Hour(), 0, 0, 0, loc)
		end := to.In(loc)
		buckets := map[string]*TrendPoint{}
		keys := make([]string, 0, 24)
		for t := start; t.Before(end) && len(keys) < 48; t = t.Add(time.Hour) {
			k := t.Format("2006-01-02T15")
			keys = append(keys, k)
			buckets[k] = &TrendPoint{Key: k, Label: t.Format("15:00")}
		}
		for _, o := range orders {
			if o.PaymentStatus != model.PayPaid {
				continue
			}
			k := o.CreatedAt.In(loc).Format("2006-01-02T15")
			if pt, ok := buckets[k]; ok {
				pt.Orders++
				pt.Revenue += o.Total
			}
		}
		out := make([]TrendPoint, 0, len(keys))
		for _, k := range keys {
			out = append(out, *buckets[k])
		}
		return out, "hour"
	}

	start := from.In(loc)
	start = time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, loc)
	end := to.In(loc)
	buckets := map[string]*TrendPoint{}
	keys := make([]string, 0, 31)
	for t := start; t.Before(end) && len(keys) < 95; t = t.AddDate(0, 0, 1) {
		k := t.Format("2006-01-02")
		keys = append(keys, k)
		lbl := t.Format("Mon 2")
		if dur > 10*24*time.Hour {
			lbl = t.Format("Jan 2")
		}
		buckets[k] = &TrendPoint{Key: k, Label: lbl}
	}
	for _, o := range orders {
		if o.PaymentStatus != model.PayPaid {
			continue
		}
		k := o.CreatedAt.In(loc).Format("2006-01-02")
		if pt, ok := buckets[k]; ok {
			pt.Orders++
			pt.Revenue += o.Total
		}
	}
	out := make([]TrendPoint, 0, len(keys))
	for _, k := range keys {
		out = append(out, *buckets[k])
	}
	return out, "day"
}

func summarizeBreakdowns(orders []model.Order) ([]BreakdownStat, []BreakdownStat) {
	chMap := map[string]*BreakdownStat{}
	payMap := map[string]*BreakdownStat{}
	for _, o := range orders {
		if o.Status == model.OrderCancelled {
			continue
		}
		ck, cl := normalizeOrderChannel(o.Channel)
		cs := chMap[ck]
		if cs == nil {
			cs = &BreakdownStat{Key: ck, Label: cl}
			chMap[ck] = cs
		}
		cs.Orders++
		if o.PaymentStatus == model.PayPaid {
			cs.Revenue += o.Total
		}

		if o.PaymentStatus == model.PayPaid {
			pk, pl := normalizePaymentKind(o.PaymentMethod)
			ps := payMap[pk]
			if ps == nil {
				ps = &BreakdownStat{Key: pk, Label: pl}
				payMap[pk] = ps
			}
			ps.Orders++
			ps.Revenue += o.Total
		}
	}
	chOut := make([]BreakdownStat, 0, len(chMap))
	for _, v := range chMap {
		chOut = append(chOut, *v)
	}
	sort.Slice(chOut, func(i, j int) bool {
		if chOut[i].Revenue != chOut[j].Revenue {
			return chOut[i].Revenue > chOut[j].Revenue
		}
		return chOut[i].Orders > chOut[j].Orders
	})
	payOut := make([]BreakdownStat, 0, len(payMap))
	for _, v := range payMap {
		payOut = append(payOut, *v)
	}
	sort.Slice(payOut, func(i, j int) bool {
		if payOut[i].Revenue != payOut[j].Revenue {
			return payOut[i].Revenue > payOut[j].Revenue
		}
		return payOut[i].Orders > payOut[j].Orders
	})
	return chOut, payOut
}

func (s *Service) resolveDateRange(rest model.Restaurant, from, to time.Time) (time.Time, time.Time) {
	loc := locOf(rest.Timezone)
	now := s.now().In(loc)
	if to.IsZero() {
		to = time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 999000000, loc).UTC()
	}
	if from.IsZero() {
		from = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc).UTC()
	}
	if !to.After(from) {
		to = from.Add(24 * time.Hour)
	}
	return from, to
}

// BusinessOverview returns the Owner/Manager overall (or branch-filtered) executive view
// across sales, orders, tips, channels, payment methods, live operations pulse, and per-branch metrics.
func (s *Service) BusinessOverview(ctx context.Context, actor Actor, from, to time.Time, branchID primitive.ObjectID) (BusinessOverviewResponse, error) {
	if !actor.IsOwner() && !actor.Can(rbac.AnalyticsView) && !actor.Can(rbac.ReceiptsStatements) {
		return BusinessOverviewResponse{}, Forbidden(rbac.AnalyticsView)
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return BusinessOverviewResponse{}, err
	}
	from, to = s.resolveDateRange(rest, from, to)
	dur := to.Sub(from)
	prevFrom := from.Add(-dur)
	prevTo := from

	effectiveBranch := actor.Branch(branchID)
	canSeeAll := actor.IsOwner() || actor.BranchID.IsZero()

	// Load branches visible to this actor.
	branchFilter := bson.M{"restaurantId": actor.RestaurantID}
	if !canSeeAll && !actor.BranchID.IsZero() {
		branchFilter["_id"] = actor.BranchID
	}
	branches, err := listAll[model.Branch](ctx, s.c("branches"), branchFilter, options.Find().SetSort(bson.D{{Key: "isPrimary", Value: -1}, {Key: "name", Value: 1}}))
	if err != nil {
		return BusinessOverviewResponse{}, err
	}
	branchNames := map[primitive.ObjectID]string{}
	for _, b := range branches {
		branchNames[b.ID] = b.Name
	}

	// Query current-period orders.
	ordFilter := bson.M{
		"restaurantId": actor.RestaurantID,
		"createdAt":    bson.M{"$gte": from, "$lt": to},
	}
	if !effectiveBranch.IsZero() {
		ordFilter["branchId"] = effectiveBranch
	}
	orders, err := listAll[model.Order](ctx, s.c("orders"), ordFilter, options.Find().SetLimit(2500))
	if err != nil {
		return BusinessOverviewResponse{}, err
	}

	// Query previous-period paid orders for comparison deltas.
	prevFilter := bson.M{
		"restaurantId":  actor.RestaurantID,
		"paymentStatus": model.PayPaid,
		"createdAt":     bson.M{"$gte": prevFrom, "$lt": prevTo},
	}
	if !effectiveBranch.IsZero() {
		prevFilter["branchId"] = effectiveBranch
	}
	prevOrders, _ := listAll[model.Order](ctx, s.c("orders"), prevFilter, options.Find().SetLimit(2500))

	var sales OverviewSales
	for _, po := range prevOrders {
		sales.PrevPaidOrders++
		sales.PrevGrossSales += po.Total
	}

	itemsMap := map[string]*TopItem{}
	byBranchMap := map[primitive.ObjectID]*BranchMetric{}
	for _, b := range branches {
		if !effectiveBranch.IsZero() && b.ID != effectiveBranch {
			continue
		}
		byBranchMap[b.ID] = &BranchMetric{BranchID: b.ID.Hex(), BranchName: b.Name}
	}

	for _, o := range orders {
		if o.Status == model.OrderCancelled {
			sales.CancelledOrders++
			continue
		}
		bm := byBranchMap[o.BranchID]
		if bm == nil && !o.BranchID.IsZero() && (effectiveBranch.IsZero() || o.BranchID == effectiveBranch) {
			name := branchNames[o.BranchID]
			if name == "" {
				name = "Branch"
			}
			bm = &BranchMetric{BranchID: o.BranchID.Hex(), BranchName: name}
			byBranchMap[o.BranchID] = bm
		}
		if o.PaymentStatus == model.PayPaid {
			sales.PaidOrders++
			sales.GrossSales += o.Total
			sales.Discounts += o.Discount
			sales.ServiceCharge += o.ServiceCharge
			sales.Tax += o.Tax
			sales.Tips += o.Tip
			net := o.Subtotal - o.Discount
			if net < 0 {
				net = 0
			}
			sales.NetSales += net
			if bm != nil {
				bm.PaidOrders++
				bm.GrossSales += o.Total
				bm.Tips += o.Tip
			}
			for _, ln := range o.Lines {
				it := itemsMap[ln.Name]
				if it == nil {
					it = &TopItem{Name: ln.Name}
					itemsMap[ln.Name] = it
				}
				it.Qty += ln.Qty
				it.Revenue += ln.LineTotal
			}
		} else {
			sales.UnpaidOrders++
			sales.UnpaidBalance += o.Total
			if bm != nil {
				bm.UnpaidBalance += o.Total
			}
		}
	}
	sales.Refunds, _ = s.refundsIn(ctx, actor.RestaurantID, effectiveBranch, from, to)
	if sales.PaidOrders > 0 {
		sales.AverageOrderValue = float64(sales.GrossSales) / float64(sales.PaidOrders)
	}
	sales.SalesDeltaPct = computeDeltaPct(float64(sales.GrossSales), float64(sales.PrevGrossSales))
	sales.OrdersDeltaPct = computeDeltaPct(float64(sales.PaidOrders), float64(sales.PrevPaidOrders))

	topItems := make([]TopItem, 0, len(itemsMap))
	for _, it := range itemsMap {
		topItems = append(topItems, *it)
	}
	sortTop(topItems)
	if len(topItems) > 6 {
		topItems = topItems[:6]
	}

	loc := locOf(rest.Timezone)
	series, granularity := buildTrendSeries(orders, from, to, loc)
	byChannel, byPayment := summarizeBreakdowns(orders)

	// Live operational pulse (active kitchen orders, tables, calls, feedback) scoped to branch.
	pulse := OverviewPulse{}
	liveOrdFilter := bson.M{
		"restaurantId": actor.RestaurantID,
		"status":       bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady}},
	}
	if !effectiveBranch.IsZero() {
		liveOrdFilter["branchId"] = effectiveBranch
	}
	liveOrders, _ := listAll[model.Order](ctx, s.c("orders"), liveOrdFilter, options.Find().SetLimit(300))
	now := s.now()
	lateCutoff := time.Duration(rest.KitchenLateMin) * time.Minute
	if lateCutoff <= 0 {
		lateCutoff = 18 * time.Minute
	}
	for _, o := range liveOrders {
		pulse.ActiveOrders++
		if o.Status == model.OrderPreparing {
			pulse.PreparingOrders++
		}
		if o.Status == model.OrderReady {
			pulse.ReadyOrders++
		}
		if o.TableID.IsZero() {
			pulse.WalkInActive++
		}
		if o.Status == model.OrderNew || o.Status == model.OrderPreparing {
			anchor := o.CreatedAt
			if o.Status == model.OrderPreparing && o.AcceptedAt != nil {
				anchor = *o.AcceptedAt
			}
			if now.Sub(anchor) >= lateCutoff {
				pulse.LateOrders++
			}
		}
	}

	tblFilter := bson.M{"restaurantId": actor.RestaurantID}
	if !effectiveBranch.IsZero() {
		tblFilter["branchId"] = effectiveBranch
	}
	tables, _ := listAll[model.Table](ctx, s.c("tables"), tblFilter, options.Find().SetLimit(500))
	for _, t := range tables {
		pulse.TotalTables++
		if t.Status == "occupied" {
			pulse.OccupiedTables++
		}
		if bm := byBranchMap[t.BranchID]; bm != nil {
			bm.TotalTables++
			if t.Status == "occupied" {
				bm.OccupiedTables++
			}
		}
	}

	callFilter := bson.M{
		"restaurantId": actor.RestaurantID,
		"status":       bson.M{"$in": []string{model.CallOpen, model.CallAck}},
	}
	if !effectiveBranch.IsZero() {
		callFilter["branchId"] = effectiveBranch
	}
	openCalls, _ := listAll[model.WaiterCall](ctx, s.c("waiter_calls"), callFilter, options.Find().SetLimit(200))
	for _, c := range openCalls {
		pulse.OpenCalls++
		if bm := byBranchMap[c.BranchID]; bm != nil {
			bm.OpenCalls++
		}
	}

	fbFilter := bson.M{
		"restaurantId": actor.RestaurantID,
		"createdAt":    bson.M{"$gte": from, "$lt": to},
	}
	if !effectiveBranch.IsZero() {
		fbFilter["branchId"] = effectiveBranch
	}
	fbs, _ := listAll[model.Feedback](ctx, s.c("feedback"), fbFilter, options.Find().SetLimit(500))
	fbSumByBranch := map[primitive.ObjectID]int{}
	fbCntByBranch := map[primitive.ObjectID]int{}
	for _, f := range fbs {
		fbSumByBranch[f.BranchID] += f.Rating
		fbCntByBranch[f.BranchID]++
		if f.Private && f.Status != "seen" {
			pulse.OpenLowFeedback++
			if bm := byBranchMap[f.BranchID]; bm != nil {
				bm.OpenLowFeedback++
			}
		}
	}

	byBranch := make([]BranchMetric, 0, len(byBranchMap))
	for bid, bm := range byBranchMap {
		if bm.PaidOrders > 0 {
			bm.AverageOrderValue = float64(bm.GrossSales) / float64(bm.PaidOrders)
		}
		if cnt := fbCntByBranch[bid]; cnt > 0 {
			bm.FeedbackAverage = math.Round((float64(fbSumByBranch[bid])/float64(cnt))*10) / 10
		}
		byBranch = append(byBranch, *bm)
	}
	sort.Slice(byBranch, func(i, j int) bool {
		if byBranch[i].GrossSales != byBranch[j].GrossSales {
			return byBranch[i].GrossSales > byBranch[j].GrossSales
		}
		return byBranch[i].BranchName < byBranch[j].BranchName
	})

	scope := "overall"
	scopeBranchID := ""
	scopeBranchName := ""
	if !effectiveBranch.IsZero() {
		scope = "branch"
		scopeBranchID = effectiveBranch.Hex()
		scopeBranchName = branchNames[effectiveBranch]
	}

	return BusinessOverviewResponse{
		Scope:             scope,
		BranchID:          scopeBranchID,
		BranchName:        scopeBranchName,
		CanSeeAllBranches: canSeeAll,
		Currency:          rest.Currency,
		From:              from,
		To:                to,
		Sales:             sales,
		Series:            series,
		Granularity:       granularity,
		ByBranch:          byBranch,
		ByChannel:         byChannel,
		ByPayment:         byPayment,
		TopItems:          topItems,
		Pulse:             pulse,
	}, nil
}

// OrderStats computes branch- and date-scoped order stats for the Orders page header.
func (s *Service) OrderStats(ctx context.Context, actor Actor, from, to time.Time, branchID primitive.ObjectID) (OrderStatsResponse, error) {
	if err := actor.Need(rbac.OrdersView); err != nil {
		return OrderStatsResponse{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return OrderStatsResponse{}, err
	}
	from, to = s.resolveDateRange(rest, from, to)
	branch := actor.Branch(branchID)

	filter := bson.M{
		"restaurantId": actor.RestaurantID,
		"createdAt":    bson.M{"$gte": from, "$lt": to},
	}
	if !branch.IsZero() {
		filter["branchId"] = branch
	}
	orders, err := listAll[model.Order](ctx, s.c("orders"), filter, options.Find().SetLimit(2000))
	if err != nil {
		return OrderStatsResponse{}, err
	}

	out := OrderStatsResponse{
		CanSeeAllBranches: actor.IsOwner() || actor.BranchID.IsZero(),
		Currency:          rest.Currency,
		From:              from,
		To:                to,
	}
	if !branch.IsZero() {
		out.BranchID = branch.Hex()
	}
	for _, o := range orders {
		if o.Status == model.OrderCancelled {
			continue
		}
		out.TotalOrders++
		if o.Status == model.OrderNew || o.Status == model.OrderPreparing || o.Status == model.OrderReady {
			out.ActiveInKitchen++
		}
		if o.PaymentStatus == model.PayPaid {
			out.PaidOrders++
			out.GrossSales += o.Total
			out.Tips += o.Tip
		} else {
			out.UnpaidOrders++
			out.UnpaidBalance += o.Total
		}
	}
	if out.PaidOrders > 0 {
		out.AverageOrderValue = float64(out.GrossSales) / float64(out.PaidOrders)
	}
	out.ByChannel, _ = summarizeBreakdowns(orders)
	return out, nil
}
