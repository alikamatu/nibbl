package service

import (
	"context"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/pdf"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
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

type Analytics struct {
	From                 time.Time  `json:"from"`
	To                   time.Time  `json:"to"`
	OrderCount           int        `json:"orderCount"`
	Revenue              int64      `json:"revenue"`
	TipTotal             int64      `json:"tipTotal"`
	TippedOrders         int        `json:"tippedOrders"`
	AverageOrderValue    float64    `json:"averageOrderValue"`
	ReturnRate           float64    `json:"returnRate"`
	ReturningGuests      int        `json:"returningGuests"`
	GuestsWithOrders     int        `json:"guestsWithOrders"`
	CouponIssued         int        `json:"couponIssued"`
	CouponRedeemed       int        `json:"couponRedeemed"`
	CouponRedemptionRate float64    `json:"couponRedemptionRate"`
	TopItems             []TopItem  `json:"topItems"`
	PeakHours            []HourStat `json:"peakHours"`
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
	filter := bson.M{
		"restaurantId":  actor.RestaurantID,
		"paymentStatus": model.PayPaid,
		"createdAt":     bson.M{"$gte": from, "$lt": to},
	}
	if !branchID.IsZero() {
		filter["branchId"] = branchID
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
	loc := locOf(rest.Timezone)
	out := Analytics{From: from, To: to, TopItems: []TopItem{}, PeakHours: make([]HourStat, 24)}
	for i := range out.PeakHours {
		out.PeakHours[i].Hour = i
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
	out.Revenue = revenue
	if out.OrderCount > 0 {
		out.AverageOrderValue = float64(revenue) / float64(out.OrderCount)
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
	Total    int64
}

func (s *Service) Statement(ctx context.Context, actor Actor, from, to time.Time) (Statement, []model.Receipt, error) {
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
	cur, err := s.c("receipts").Find(ctx, bson.M{
		"restaurantId": actor.RestaurantID,
		"createdAt":    bson.M{"$gte": from, "$lt": to},
	})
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
			Table: r.TableLabel, Method: r.PaymentMethod, Discount: r.Discount, Tip: r.Tip, Total: r.Total,
		})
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
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return nil, err
	}
	st, _, err := s.Statement(ctx, actor, from, to)
	if err != nil {
		return nil, err
	}
	return pdf.RenderStatement(s.Cfg.FontDir, rest.Name, from.UTC().Format("02 Jan 2006"), to.UTC().Format("02 Jan 2006"), rest.Currency, st.Rows, pdf.StatementRow{Discount: st.Discount, Tip: st.Tip, Total: st.Total})
}

func (s *Service) StatementCSV(ctx context.Context, actor Actor, from, to time.Time) (string, error) {
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return "", err
	}
	st, _, err := s.Statement(ctx, actor, from, to)
	if err != nil {
		return "", err
	}
	b := "receipt,when,table,method,discount,tip,total\n"
	for _, row := range st.Rows {
		b += row.Number + "," + row.When + "," + row.Table + "," + row.Method + "," + money.Format(row.Discount, rest.Currency) + "," + money.Format(row.Tip, rest.Currency) + "," + money.Format(row.Total, rest.Currency) + "\n"
	}
	b += ",,,,," + money.Format(st.Tip, rest.Currency) + "," + money.Format(st.Total, rest.Currency) + "\n"
	return b, nil
}
