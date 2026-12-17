package messaging

import (
	"fmt"
	"math"
)

// ReportSummary is what the monthly report email shows; the PDF has the rest.
type ReportSummary struct {
	Restaurant   string
	Branch       string
	Month        string // "November 2026"
	Partial      bool   // a month still in progress
	Net          string // takings after refunds, formatted
	Orders       int
	AverageOrder string
	Refunds      string // empty when there were none
	NetChange    float64
	OrdersChange float64
	HadPrevious  bool
	TopDish      string
	BusiestDay   string
	Rating       string
}

func change(p float64, had bool, partial bool) string {
	switch {
	case partial:
		return "so far this month"
	case !had:
		return "no earlier month to compare"
	case p > 0:
		return fmt.Sprintf("up %.1f%% on last month", p)
	case p < 0:
		return fmt.Sprintf("down %.1f%% on last month", math.Abs(p))
	default:
		return "same as last month"
	}
}

// MonthlyReport sends a month's figures, with the full report attached as a PDF.
func (b Brand) MonthlyReport(to Person, r ReportSummary, link string) Message {
	place := r.Restaurant
	if r.Branch != "" {
		place += " · " + r.Branch
	}
	period := r.Month
	if r.Partial {
		period += " so far"
	}
	rows := []Row{
		{"Takings after refunds", fmt.Sprintf("%s (%s)", r.Net, change(r.NetChange, r.HadPrevious, r.Partial))},
		{"Orders", fmt.Sprintf("%d (%s)", r.Orders, change(r.OrdersChange, r.HadPrevious, r.Partial))},
		{"Average order", r.AverageOrder},
	}
	if r.Refunds != "" {
		rows = append(rows, Row{"Refunds", r.Refunds})
	}
	if r.TopDish != "" {
		rows = append(rows, Row{"Best seller", r.TopDish})
	}
	if r.BusiestDay != "" {
		rows = append(rows, Row{"Busiest day", r.BusiestDay})
	}
	if r.Rating != "" {
		rows = append(rows, Row{"Guest rating", r.Rating})
	}
	return Message{
		Kind:      "monthly_report",
		Subject:   fmt.Sprintf("%s: your %s report", place, period),
		Preheader: fmt.Sprintf("%s from %d orders. The full report is attached.", r.Net, r.Orders),
		Category:  "Reports",
		Tone:      ToneSuccess,
		Eyebrow:   "Monthly report",
		Heading:   fmt.Sprintf("%s at %s", period, place),
		Blocks: []Block{
			P{Text: fmt.Sprintf("Hi %s, here's how **%s** did in %s. The full report, with every breakdown, is attached as a PDF.", to.First(), place, period)},
			Details{Title: "At a glance", Rows: rows},
			Button{Label: "Open the report", URL: link},
			P{Small: true, Text: "Takings are paid orders, including tax, tips and delivery, minus refunds given that month."},
		},
		SignOff: true,
		Reason:  fmt.Sprintf("You received this because you can see reports for %s on Nibbl.", r.Restaurant),
		ReplyTo: b.SupportEmail,
	}
}
