package money

import "testing"

func TestReceiptSampleTotals(t *testing.T) {
	// Brand receipt sample: 19.50 − 2.00, service 10% = 1.75, tax 7% = 1.23, total 20.48.
	got := Compute(1950, 200, 1000, 700)
	if got.Discount != 200 || got.Service != 175 || got.Tax != 123 || got.Total != 2048 {
		t.Fatalf("totals = %+v", got)
	}
	if Format(1950, "GHS") != "GH₵ 19.50" || Format(-200, "USD") != "-$ 2.00" || Format(1000, "ZZZ") != "ZZZ 10.00" {
		t.Fatalf("format failed: %s %s %s", Format(1950, "GHS"), Format(-200, "USD"), Format(1000, "ZZZ"))
	}
}

func TestEqualSplitsRemainder(t *testing.T) {
	parts := EqualSplits(1001, 2)
	if len(parts) != 2 || parts[0] != 500 || parts[1] != 501 || parts[0]+parts[1] != 1001 {
		t.Fatalf("parts %v", parts)
	}
}

func TestPercentDiscount(t *testing.T) {
	if Discount(2000, "percent", 15) != 300 {
		t.Fatalf("15%% of 20.00 = %d", Discount(2000, "percent", 15))
	}
	if Discount(500, "fixed", 800) != 500 {
		t.Fatal("fixed discount capped at subtotal")
	}
}

func TestDiscountCapped(t *testing.T) {
	// 20% of GH₵ 500.00 (50000) is GH₵ 100.00, capped at GH₵ 50.00 (5000).
	if got := DiscountCapped(50000, "percent", 20, 5000); got != 5000 {
		t.Fatalf("capped percent = %d, want 5000", got)
	}
	// When natural discount (20% of GH₵ 100 = GH₵ 20) is below cap (GH₵ 50), keep GH₵ 20.
	if got := DiscountCapped(10000, "percent", 20, 5000); got != 2000 {
		t.Fatalf("below cap percent = %d, want 2000", got)
	}
	// Zero cap means uncapped.
	if got := DiscountCapped(50000, "percent", 20, 0); got != 10000 {
		t.Fatalf("uncapped percent = %d, want 10000", got)
	}
	// Fixed discounts ignore maxDiscount cap (already fixed).
	if got := DiscountCapped(10000, "fixed", 3000, 1000); got != 3000 {
		t.Fatalf("fixed discount = %d, want 3000", got)
	}
}
