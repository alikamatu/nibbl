package service

import (
	"testing"

	"github.com/nibbl-menu/nibbl/internal/model"
)

func TestTieredPlatformFeesAndFeeFreeTips(t *testing.T) {
	// Order: GH₵ 100.00 subtotal + GH₵ 17.00 service/tax = GH₵ 117.00 non-tip + GH₵ 15.00 tip = GH₵ 132.00 total.
	const (
		nonTip int64 = 11700
		tip    int64 = 1500
		total  int64 = nonTip + tip
	)

	// Starter: 1.5% (150 bps) on GH₵ 117.00 = 176 pesewas; 0% on tip.
	if got := ComputePlatformFee(total, total, tip, model.PlanSpecFor(model.PlanStarter).OnlineFeeBps); got != 176 {
		t.Fatalf("starter fee = %d, want 176", got)
	}
	// Growth: 1% (100 bps) on GH₵ 117.00 = 117 pesewas; 0% on tip.
	if got := ComputePlatformFee(total, total, tip, model.PlanSpecFor(model.PlanGrowth).OnlineFeeBps); got != 117 {
		t.Fatalf("growth fee = %d, want 117", got)
	}
	// Pro: 0.75% (75 bps) on GH₵ 117.00 = 88 pesewas; 0% on tip.
	if got := ComputePlatformFee(total, total, tip, model.PlanSpecFor(model.PlanPro).OnlineFeeBps); got != 88 {
		t.Fatalf("pro fee = %d, want 88", got)
	}

	// Same order with 0 tip should yield the exact same fee as with tip (proving 0% fee on tips).
	for _, plan := range []string{model.PlanStarter, model.PlanGrowth, model.PlanPro} {
		bps := model.PlanSpecFor(plan).OnlineFeeBps
		withTip := ComputePlatformFee(total, total, tip, bps)
		withoutTip := ComputePlatformFee(nonTip, nonTip, 0, bps)
		if withTip != withoutTip {
			t.Fatalf("plan %s charged fee on tip: withTip=%d withoutTip=%d", plan, withTip, withoutTip)
		}
	}

	// Split 2 ways (6600 each): non-tip share is 5850 each -> 1% on Growth = 59 pesewas.
	if got := ComputePlatformFee(6600, total, tip, 100); got != 59 {
		t.Fatalf("split fee = %d, want 59", got)
	}

	// 100% tip payment must have 0 platform fee.
	if got := ComputePlatformFee(1000, 1000, 1000, 150); got != 0 {
		t.Fatalf("tip-only fee = %d, want 0", got)
	}
}

func TestApprovedPricingPlansAndMessagePacks(t *testing.T) {
	if got := SubscriptionAmount(model.PlanStarter, model.IntervalMonthly, 0); got != 14900 {
		t.Fatalf("starter monthly = %d, want 14900", got)
	}
	if got := SubscriptionAmount(model.PlanStarter, model.IntervalYearly, 0); got != 149000 {
		t.Fatalf("starter yearly = %d, want 149000", got)
	}
	// Extra branches on Starter are ignored.
	if got := SubscriptionAmount(model.PlanStarter, model.IntervalMonthly, 2); got != 14900 {
		t.Fatalf("starter extra branches = %d, want 14900", got)
	}
	// Growth + 2 extra branches: 349 + 2*99 = GH₵ 547/mo, yearly = GH₵ 5,470/yr.
	if got := SubscriptionAmount(model.PlanGrowth, model.IntervalMonthly, 2); got != 54700 {
		t.Fatalf("growth+2 monthly = %d, want 54700", got)
	}
	if got := SubscriptionAmount(model.PlanGrowth, model.IntervalYearly, 2); got != 547000 {
		t.Fatalf("growth+2 yearly = %d, want 547000", got)
	}
	// Pro + 1 extra branch: 749 + 99 = GH₵ 848/mo.
	if got := SubscriptionAmount(model.PlanPro, model.IntervalMonthly, 1); got != 84800 {
		t.Fatalf("pro+1 monthly = %d, want 84800", got)
	}

	// Verify message packs catalog.
	packs := model.AllMessagePacks()
	if len(packs) != 3 {
		t.Fatalf("expected 3 message packs, got %d", len(packs))
	}
	if p, ok := model.MessagePackByID("pack_500"); !ok || p.Messages != 500 || p.PriceGHS != 3500 {
		t.Fatalf("unexpected pack_500: %+v %v", p, ok)
	}

	// Verify Paystack email filter skips reserved domains.
	if paystackEmailOK("owner@oliveandoak.test") || paystackEmailOK("a@foo.example") || paystackEmailOK("bad") {
		t.Fatalf("expected reserved/invalid emails to be rejected")
	}
	if !paystackEmailOK("owner@oliveandoak.com") {
		t.Fatalf("expected valid email to pass")
	}
}

func TestCouponManagementHelpers(t *testing.T) {
	code, err := CleanPublicCode("  friday15 ")
	if err != nil || code != "FRIDAY15" {
		t.Fatalf("CleanPublicCode = %q, %v; want FRIDAY15", code, err)
	}
	if _, err := CleanPublicCode("ab"); err == nil {
		t.Fatal("expected short promo code to fail")
	}
	if _, err := CleanPublicCode("BAD CODE!"); err == nil {
		t.Fatal("expected promo code with spaces/punctuation to fail")
	}
	if empty, err := CleanPublicCode("   "); err != nil || empty != "" {
		t.Fatalf("blank promo code = %q, %v; want empty nil", empty, err)
	}

	rest := model.Restaurant{Currency: "GHS"}
	terms := formatCouponTerms(rest, "percent", 10000, 5000, false, false, 50, 1)
	if terms != "Min. spend GH₵ 100.00 · Up to GH₵ 50.00 off · 1 use per guest · First 50 uses" {
		t.Fatalf("unexpected promo terms: %q", terms)
	}

	auto := autoRewardsFromRestaurant(model.Restaurant{})
	if auto.WelcomeDisabled || auto.WelcomePercent != 10 || auto.WelcomeDays != 30 {
		t.Fatalf("unexpected auto rewards defaults: %+v", auto)
	}
}
