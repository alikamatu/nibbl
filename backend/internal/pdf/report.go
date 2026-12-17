package pdf

import (
	"bytes"
	"fmt"
	"math"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-pdf/fpdf"
	"github.com/nibbl-menu/nibbl/internal/media"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
)

// RenderMonthlyReport draws a month's report on A4: the headline figures,
// money, daily sales, then dishes, busy times, guests and delivery.
func RenderMonthlyReport(fontDir, brandDir string, r model.MonthlyReport, logo []byte) ([]byte, error) {
	doc := fpdf.New("P", "mm", "A4", "")
	doc.SetMargins(16, 16, 16)
	doc.SetAutoPageBreak(true, 18)
	doc.SetFontLocation("")
	if err := loadFonts(doc, fontDir); err != nil {
		return nil, err
	}
	const left, width = 16.0, 178.0
	cur := r.Currency
	m := func(v int64) string { return money.Format(v, cur) }
	period := monthTitle(r.Month)
	if r.Partial {
		period += " (so far)"
	}
	place := r.RestaurantName
	if r.BranchName != "" {
		place += " · " + r.BranchName
	}

	doc.SetFooterFunc(func() {
		doc.SetY(-12)
		doc.SetFont("Inter", "", 7.5)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.CellFormat(0, 5, fmt.Sprintf("%s · %s · page %d", place, period, doc.PageNo()), "", 0, "L", false, 0, "")
		doc.CellFormat(0, 5, "Made with Nibbl", "", 0, "R", false, 0, "")
	})

	// ---------- Page 1: the month at a glance ----------
	doc.AddPage()
	logoW := reportLogo(doc, logo, left, 14)
	if logoW == 0 {
		nibbl := filepath.Join(brandDir, "nibbl-logo-horizontal-fullcolour-800w.png")
		doc.ImageOptions(nibbl, left, 15, 30, 0, false, fpdf.ImageOptions{ImageType: "PNG"}, 0, "")
	}
	doc.SetXY(left, 32)
	doc.SetFont("MonoBold", "", 8)
	doc.SetTextColor(blueR, blueG, blueB)
	doc.CellFormat(0, 5, "MONTHLY REPORT", "", 1, "L", false, 0, "")
	doc.SetFont("Jakarta", "", 22)
	doc.SetTextColor(midnightR, midnightG, midnightB)
	doc.CellFormat(0, 10, period, "", 1, "L", false, 0, "")
	doc.SetFont("Inter", "", 10)
	doc.SetTextColor(slateR, slateG, slateB)
	doc.CellFormat(0, 6, place+"  ·  generated "+r.GeneratedAt.In(loc(r.Timezone)).Format("2 Jan 2006, 15:04"), "", 1, "L", false, 0, "")
	doc.Ln(5)

	// Four headline tiles.
	// A month in progress isn't compared with a whole month: it would mislead.
	had := r.Prev.Orders > 0 && !r.Partial
	compare := func(curr, prev int64) string {
		if r.Partial {
			return "month in progress"
		}
		return changeText(curr, prev, had)
	}
	tiles := []struct{ label, value, sub string }{
		{"Takings after refunds", m(r.Sales.Net), compare(r.Sales.Net, r.Prev.Net)},
		{"Orders", fmt.Sprint(r.Sales.Orders), compare(int64(r.Sales.Orders), int64(r.Prev.Orders))},
		{"Average order", m(r.Sales.AverageOrder), compare(r.Sales.AverageOrder, r.Prev.AverageOrder)},
		{"Refunds", m(r.Sales.Refunds), fmt.Sprintf("%d refund%s", r.Sales.RefundCount, plural(r.Sales.RefundCount))},
	}
	tileW, gap := (width-9)/4, 3.0
	y := doc.GetY()
	for i, t := range tiles {
		x := left + float64(i)*(tileW+gap)
		doc.SetFillColor(246, 248, 251)
		doc.RoundedRect(x, y, tileW, 26, 3, "1234", "F")
		doc.SetXY(x+4, y+4)
		doc.SetFont("Inter", "", 8)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.CellFormat(tileW-8, 4, t.label, "", 2, "L", false, 0, "")
		doc.SetX(x + 4)
		doc.SetFont("Jakarta", "", 14)
		doc.SetTextColor(midnightR, midnightG, midnightB)
		doc.CellFormat(tileW-8, 9, fitText(doc, t.value, tileW-8), "", 2, "L", false, 0, "")
		doc.SetX(x + 4)
		doc.SetFont("Inter", "", 7.5)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.CellFormat(tileW-8, 4, fitText(doc, t.sub, tileW-8), "", 0, "L", false, 0, "")
	}
	doc.SetY(y + 32)

	// Money.
	heading(doc, "Money")
	ledger := [][2]string{
		{"Gross sales (paid orders)", m(r.Sales.Gross)},
		{"Refunds given this month", "−" + m(r.Sales.Refunds)},
		{"Takings after refunds", m(r.Sales.Net)},
		{"Includes tips", m(r.Sales.Tips)},
		{"Includes tax", m(r.Sales.Tax)},
		{"Includes service charge", m(r.Sales.ServiceCharge)},
		{"Includes delivery fees", m(r.Sales.DeliveryFees)},
		{"Discounts given", m(r.Sales.Discounts)},
	}
	for i, row := range ledger {
		bold := i == 2
		ledgerRow(doc, left, width, row[0], row[1], bold)
	}
	doc.Ln(4)

	// Daily sales.
	heading(doc, "Sales by day")
	chartY := doc.GetY()
	barChart(doc, left, chartY, width, 42, r.Days, func(i int, s model.ReportSlice) string {
		if i == 0 || (i+1)%5 == 0 {
			return strings.Fields(s.Label)[0]
		}
		return ""
	})
	doc.SetY(chartY + 52)

	// Order types and payments, side by side.
	half := (width - 8) / 2
	y = doc.GetY()
	sliceTable(doc, left, y, half, "How orders came in", r.ByType, "Orders", m, false)
	sliceTable(doc, left+half+8, y, half, "How guests paid", r.ByPayment, "Orders", m, false)

	// ---------- Page 2: dishes, busy times, guests, delivery ----------
	doc.AddPage()
	heading(doc, "Best-selling dishes")
	sliceTable(doc, left, doc.GetY(), width, "", r.TopItems, "Sold", m, true)
	doc.Ln(4)

	heading(doc, "Busiest days and hours")
	y = doc.GetY()
	barChart(doc, left, y, half, 34, r.Weekdays, func(_ int, s model.ReportSlice) string { return s.Label[:3] })
	barChart(doc, left+half+8, y, half, 34, r.Hours, func(i int, s model.ReportSlice) string {
		if i%3 == 0 {
			return s.Label[:2]
		}
		return ""
	})
	doc.SetY(y + 42)

	heading(doc, "Guests, offers and feedback")
	var notes [][2]string
	if r.Detailed {
		notes = append(notes,
			[2]string{"Guests who left a number", fmt.Sprint(r.Guests.Identified)},
			[2]string{"New guests", fmt.Sprint(r.Guests.New)},
			[2]string{"Returning guests", fmt.Sprint(r.Guests.Returning)},
		)
	}
	notes = append(notes,
		[2]string{"Coupon codes issued", fmt.Sprint(r.Coupons.Issued)},
		[2]string{"Coupon codes used", fmt.Sprint(r.Coupons.Redeemed)},
		[2]string{"Ratings received", fmt.Sprint(r.Feedback.Count)},
	)
	if r.Feedback.Count > 0 {
		notes = append(notes,
			[2]string{"Average rating", fmt.Sprintf("%.1f out of 5", r.Feedback.Average)},
			[2]string{"Low ratings (2 or less)", fmt.Sprint(r.Feedback.Low)},
		)
	}
	for _, n := range notes {
		ledgerRow(doc, left, width, n[0], n[1], false)
	}
	doc.Ln(4)

	if r.Delivery.Count > 0 {
		heading(doc, "Delivery")
		ledgerRow(doc, left, width, "Deliveries", fmt.Sprint(r.Delivery.Count), false)
		ledgerRow(doc, left, width, "Delivery fees", m(r.Delivery.Fees), false)
		if r.Delivery.AverageKm > 0 {
			ledgerRow(doc, left, width, "Average distance", fmt.Sprintf("%.1f km", r.Delivery.AverageKm), false)
		}
		if r.Delivery.AverageMinutes > 0 {
			ledgerRow(doc, left, width, "Average time, payment to door", fmt.Sprintf("%d min", r.Delivery.AverageMinutes), false)
		}
		if len(r.Delivery.Riders) > 0 {
			doc.Ln(2)
			sliceTable(doc, left, doc.GetY(), width, "Deliveries by rider", r.Delivery.Riders, "Deliveries", m, false)
		}
		doc.Ln(4)
	}

	if len(r.ByBranch) > 0 {
		heading(doc, "Branches")
		sliceTable(doc, left, doc.GetY(), width, "", r.ByBranch, "Orders", m, false)
		doc.Ln(2)
	}

	doc.Ln(3)
	doc.SetFont("Inter", "", 7.5)
	doc.SetTextColor(slateR, slateG, slateB)
	doc.MultiCell(width, 4, "Gross sales are paid orders placed this month, including tax, tips, service charge and delivery fees. "+
		"Refunds count in the month they were given, so a past month's report never changes. "+
		"Times are in the restaurant's time zone ("+firstNonEmpty(r.Timezone, "UTC")+").", "", "L", false)

	if doc.Error() != nil {
		return nil, doc.Error()
	}
	var buf bytes.Buffer
	if err := doc.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func monthTitle(month string) string {
	t, err := time.Parse("2006-01", month)
	if err != nil {
		return month
	}
	return t.Format("January 2006")
}

func loc(tz string) *time.Location {
	if l, err := time.LoadLocation(tz); err == nil && tz != "" {
		return l
	}
	return time.UTC
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

// countText is "1 order", "3 orders", "2 sold".
func countText(n int, label string) string {
	label = strings.ToLower(label)
	if n == 1 && strings.HasSuffix(label, "s") && label != "sold" {
		label = strings.TrimSuffix(label, "s")
	}
	if label == "deliverie" {
		label = "delivery"
	}
	return fmt.Sprintf("%d %s", n, label)
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}

func changeText(curr, prev int64, had bool) string {
	if !had || prev == 0 {
		return "no earlier month to compare"
	}
	p := float64(curr-prev) / float64(prev) * 100
	switch {
	case math.Abs(p) < 0.05:
		return "same as last month"
	case p > 0:
		return fmt.Sprintf("up %.1f%% on last month", p)
	default:
		return fmt.Sprintf("down %.1f%% on last month", -p)
	}
}

// fitText shortens text to fit w, with an ellipsis.
func fitText(doc *fpdf.Fpdf, s string, w float64) string {
	if doc.GetStringWidth(s) <= w {
		return s
	}
	r := []rune(s)
	for len(r) > 1 && doc.GetStringWidth(string(r)+"…") > w {
		r = r[:len(r)-1]
	}
	return string(r) + "…"
}

func heading(doc *fpdf.Fpdf, title string) {
	if doc.GetY() > 250 {
		doc.AddPage()
	}
	doc.SetFont("Jakarta", "", 12)
	doc.SetTextColor(midnightR, midnightG, midnightB)
	doc.CellFormat(0, 8, title, "", 1, "L", false, 0, "")
}

func ledgerRow(doc *fpdf.Fpdf, x, w float64, label, value string, bold bool) {
	if doc.GetY() > 272 {
		doc.AddPage()
	}
	doc.SetX(x)
	font := "Inter"
	if bold {
		font = "Jakarta"
	}
	doc.SetFont(font, "", 9.5)
	doc.SetTextColor(midnightR, midnightG, midnightB)
	doc.CellFormat(w*0.6, 6.5, label, "", 0, "L", false, 0, "")
	// Amounts use Inter: the monospace font has no cedi sign (₵).
	doc.SetFont(font, "", 9.5)
	doc.CellFormat(w*0.4, 6.5, value, "", 1, "R", false, 0, "")
	doc.SetDrawColor(mistR, mistG, mistB)
	doc.Line(x, doc.GetY(), x+w, doc.GetY())
}

// sliceTable lists rows of a breakdown with a share bar.
func sliceTable(doc *fpdf.Fpdf, x, y, w float64, title string, rows []model.ReportSlice, countLabel string, m func(int64) string, byCount bool) {
	doc.SetXY(x, y)
	if title != "" {
		doc.SetFont("Inter", "", 9)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.CellFormat(w, 6, title, "", 2, "L", false, 0, "")
	}
	if len(rows) == 0 {
		doc.SetX(x)
		doc.SetFont("Inter", "", 9)
		doc.CellFormat(w, 6, "Nothing this month.", "", 2, "L", false, 0, "")
		return
	}
	var max float64
	for _, r := range rows {
		v := float64(r.Sales)
		if byCount {
			v = float64(r.Orders)
		}
		max = math.Max(max, v)
	}
	labelW, countW, moneyW := w*0.5, w*0.18, w*0.32
	for _, r := range rows {
		if doc.GetY() > 272 {
			doc.AddPage()
		}
		rowY := doc.GetY()
		v := float64(r.Sales)
		if byCount {
			v = float64(r.Orders)
		}
		if max > 0 {
			doc.SetFillColor(232, 238, 255)
			doc.Rect(x, rowY+0.8, labelW*v/max, 5.2, "F")
		}
		doc.SetX(x + 1.5)
		doc.SetFont("Inter", "", 9)
		doc.SetTextColor(midnightR, midnightG, midnightB)
		doc.CellFormat(labelW-1.5, 6.8, fitText(doc, r.Label, labelW-3), "", 0, "L", false, 0, "")
		doc.SetFont("Inter", "", 9)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.CellFormat(countW, 6.8, countText(r.Orders, countLabel), "", 0, "R", false, 0, "")
		doc.SetTextColor(midnightR, midnightG, midnightB)
		doc.CellFormat(moneyW, 6.8, m(r.Sales), "", 1, "R", false, 0, "")
		doc.SetX(x)
	}
}

// barChart draws one bar per slice by sales, with sparse labels.
func barChart(doc *fpdf.Fpdf, x, y, w, h float64, rows []model.ReportSlice, label func(int, model.ReportSlice) string) {
	if len(rows) == 0 {
		return
	}
	var max int64
	for _, r := range rows {
		if r.Sales > max {
			max = r.Sales
		}
	}
	doc.SetDrawColor(mistR, mistG, mistB)
	doc.Line(x, y+h, x+w, y+h)
	slot := w / float64(len(rows))
	barW := slot * 0.7
	for i, r := range rows {
		bx := x + float64(i)*slot + (slot-barW)/2
		if max > 0 && r.Sales > 0 {
			bh := (h - 2) * float64(r.Sales) / float64(max)
			doc.SetFillColor(blueR, blueG, blueB)
			doc.Rect(bx, y+h-bh, barW, bh, "F")
		}
		if l := label(i, r); l != "" {
			doc.SetFont("Inter", "", 6.5)
			doc.SetTextColor(slateR, slateG, slateB)
			doc.SetXY(x+float64(i)*slot-2, y+h+1)
			doc.CellFormat(slot+4, 4, l, "", 0, "C", false, 0, "")
		}
	}
	if max == 0 {
		doc.SetXY(x, y+h/2-3)
		doc.SetFont("Inter", "", 9)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.CellFormat(w, 6, "No sales yet.", "", 0, "C", false, 0, "")
	}
}

// reportLogo draws the restaurant's logo at the top left and returns its width.
func reportLogo(doc *fpdf.Fpdf, logo []byte, x, y float64) float64 {
	imgBytes, kind, ok := media.ForPDF(logo)
	if !ok {
		return 0
	}
	info := doc.RegisterImageOptionsReader("report-logo", fpdf.ImageOptions{ImageType: kind}, bytes.NewReader(imgBytes))
	if doc.Err() || info == nil || info.Height() == 0 {
		doc.ClearError()
		return 0
	}
	h := 14.0
	w := h * info.Width() / info.Height()
	if w > 50 {
		w, h = 50, 50*info.Height()/info.Width()
	}
	doc.ImageOptions("report-logo", x, y, w, h, false, fpdf.ImageOptions{ImageType: kind}, 0, "")
	return w
}
