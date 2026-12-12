package money

import (
	"fmt"
	"strings"
)

// Amounts stay in integer minor units. Format is the only way to show them:
// an ISO 4217 code becomes a symbol and two decimals, for example GH₵ 19.50.

func Pct(amount int64, bps int) int64 {
	if bps <= 0 || amount <= 0 {
		return 0
	}
	n := amount * int64(bps)
	return (n + 5000) / 10000
}

// symbols are the display marks for codes a restaurant is likely to choose.
// An unknown code is shown as the code itself so the amount is never bare.
var symbols = map[string]string{
	"GHS": "GH₵",
	"NGN": "₦",
	"USD": "$",
	"EUR": "€",
	"GBP": "£",
	"CAD": "C$",
	"AUD": "A$",
	"ZAR": "R",
	"KES": "KSh",
	"INR": "₹",
	"XOF": "CFA",
	"XAF": "FCFA",
	"JPY": "¥",
	"CNY": "¥",
	"CHF": "CHF",
}

// Format renders minor units with the restaurant currency. Empty code uses GHS.
func Format(cents int64, currency string) string {
	code := strings.ToUpper(strings.TrimSpace(currency))
	if len(code) != 3 {
		code = "GHS"
	}
	symbol, ok := symbols[code]
	if !ok {
		symbol = code
	}
	sign := ""
	if cents < 0 {
		sign = "-"
		cents = -cents
	}
	return fmt.Sprintf("%s%s %d.%02d", sign, symbol, cents/100, cents%100)
}

type Totals struct {
	Subtotal int64
	Discount int64
	Service  int64
	Tax      int64
	Total    int64
}

// Compute applies the discount, then service charge and tax, each on the discounted subtotal.
// Service and tax do not compound. Half-up rounding. This matches the receipt sample:
// 19.50 − 2.00, service 10% = 1.75, tax 7% = 1.23, total 20.48.
func Compute(subtotal, discount int64, serviceBps, taxBps int) Totals {
	if discount < 0 {
		discount = 0
	}
	if discount > subtotal {
		discount = subtotal
	}
	base := subtotal - discount
	service := Pct(base, serviceBps)
	tax := Pct(base, taxBps)
	return Totals{
		Subtotal: subtotal,
		Discount: discount,
		Service:  service,
		Tax:      tax,
		Total:    base + service + tax,
	}
}

// Discount for a percent (0–100) or a fixed minor-unit amount.
func Discount(subtotal int64, kind string, value int64) int64 {
	return DiscountCapped(subtotal, kind, value, 0)
}

// DiscountCapped computes a percentage or fixed discount and optionally caps percentage discounts at maxDiscount (when > 0).
func DiscountCapped(subtotal int64, kind string, value, maxDiscount int64) int64 {
	var d int64
	switch kind {
	case "percent":
		if value < 0 {
			value = 0
		}
		if value > 100 {
			value = 100
		}
		d = Pct(subtotal, int(value)*100)
		if maxDiscount > 0 && d > maxDiscount {
			d = maxDiscount
		}
	case "fixed":
		if value < 0 {
			return 0
		}
		d = value
	default:
		return 0
	}
	if d > subtotal {
		d = subtotal
	}
	if d < 0 {
		return 0
	}
	return d
}

// EqualSplits divides a total into n shares. The last share takes the remainder.
func EqualSplits(total int64, people int) []int64 {
	if people < 1 {
		people = 1
	}
	base := total / int64(people)
	rem := total % int64(people)
	out := make([]int64, people)
	for i := 0; i < people; i++ {
		out[i] = base
	}
	out[people-1] += rem
	return out
}
