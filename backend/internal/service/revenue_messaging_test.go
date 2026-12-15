package service

import (
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson/primitive"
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

	tags := CleanFeedbackTags([]string{"Food", " wait_time ", "food", "invalid_tag", "VALUE"})
	if len(tags) != 3 || tags[0] != "food" || tags[1] != "wait_time" || tags[2] != "value" {
		t.Fatalf("unexpected cleaned feedback tags: %v", tags)
	}
}

func TestFloorTableStatePriority(t *testing.T) {
	// Free when no orders or calls.
	if st, unpaid, active := ComputeFloorTableState("free", nil, nil); st != FloorStateFree || unpaid != 0 || active != 0 {
		t.Fatalf("free = %s, %d, %d", st, unpaid, active)
	}
	// Occupied when paid active order is preparing.
	paidActive := []model.Order{{Status: model.OrderPreparing, PaymentStatus: model.PayPaid, Total: 5000}}
	if st, unpaid, active := ComputeFloorTableState("occupied", paidActive, nil); st != FloorStateOccupied || unpaid != 0 || active != 1 {
		t.Fatalf("occupied = %s, %d, %d", st, unpaid, active)
	}
	// Unpaid when served order still has unpaid balance.
	unpaidServed := []model.Order{{Status: model.OrderServed, PaymentStatus: model.PayLater, Total: 8500}}
	if st, unpaid, _ := ComputeFloorTableState("free", unpaidServed, nil); st != FloorStateUnpaid || unpaid != 8500 {
		t.Fatalf("unpaid = %s, %d", st, unpaid)
	}
	// Calling takes top priority over unpaid and occupied.
	openCall := []model.WaiterCall{{Status: model.CallOpen, Reason: model.ReasonBill}}
	if st, unpaid, _ := ComputeFloorTableState("occupied", unpaidServed, openCall); st != FloorStateCalling || unpaid != 8500 {
		t.Fatalf("calling = %s, %d", st, unpaid)
	}
}

func TestMenuControlSchedules(t *testing.T) {
	accra := locOf("Africa/Accra")

	breakfast := model.MenuSchedule{ID: "bf", Name: "Breakfast", StartMin: 7 * 60, EndMin: 11 * 60, Active: true}
	lunch := model.MenuSchedule{ID: "ln", Name: "Lunch", StartMin: 11 * 60, EndMin: 16 * 60, Active: true}
	lateNight := model.MenuSchedule{ID: "late", Name: "Late Night", StartMin: 22 * 60, EndMin: 2 * 60, Days: []int{5, 6}, Active: true}

	// Friday 09:30 -> Breakfast active, Lunch next at 11 AM.
	friMorning := time.Date(2026, 12, 11, 9, 30, 0, 0, accra)
	if !ScheduleActiveAt(breakfast, accra, friMorning) {
		t.Fatal("expected breakfast active at 09:30")
	}
	if ScheduleActiveAt(lunch, accra, friMorning) {
		t.Fatal("expected lunch inactive at 09:30")
	}

	// Saturday 01:15 -> Late Night overnight segment belongs to Friday (5), so it must be active!
	satEarly := time.Date(2026, 12, 12, 1, 15, 0, 0, accra)
	if !ScheduleActiveAt(lateNight, accra, satEarly) {
		t.Fatal("expected Friday late night overnight window active at Saturday 01:15")
	}
	// Monday 01:15 -> Sunday (0) is not in [5, 6], so Late Night must be inactive.
	monEarly := time.Date(2026, 12, 14, 1, 15, 0, 0, accra)
	if ScheduleActiveAt(lateNight, accra, monEarly) {
		t.Fatal("expected late night inactive at Monday 01:15")
	}

	rest := model.Restaurant{
		Timezone:      "Africa/Accra",
		MenuSchedules: []model.MenuSchedule{breakfast, lunch, lateNight},
	}
	eval := EvaluateMenuSchedules(rest, friMorning)
	if eval.ServingLabel != "Serving Breakfast · until 11 AM" {
		t.Fatalf("ServingLabel = %q, want Serving Breakfast · until 11 AM", eval.ServingLabel)
	}
	if eval.Next == nil || eval.Next.ID != "ln" || eval.Next.StartsAt != "11 AM" {
		t.Fatalf("Next = %+v, want Lunch at 11 AM", eval.Next)
	}

	// Between shifts (Friday 18:00): no schedule active, next is Late Night at 10 PM.
	friEvening := time.Date(2026, 12, 11, 18, 0, 0, 0, accra)
	evalOff := EvaluateMenuSchedules(rest, friEvening)
	if len(evalOff.Active) != 0 || evalOff.ServingLabel != "" {
		t.Fatalf("expected between shifts, got active=%d label=%q", len(evalOff.Active), evalOff.ServingLabel)
	}
	if evalOff.Next == nil || evalOff.Next.ID != "late" || evalOff.Next.StartsAt != "10 PM" {
		t.Fatalf("Next between shifts = %+v, want Late Night at 10 PM", evalOff.Next)
	}

	// Item visibility: all-day category, scheduled category, and per-item override.
	allDayCat := model.Category{Active: true}
	breakfastCat := model.Category{Active: true, ScheduleIDs: []string{"bf"}}
	itemInherited := model.Item{Active: true}
	itemOverrideLunch := model.Item{Active: true, ScheduleIDs: []string{"ln"}}

	if !ItemVisibleAt(itemInherited, &allDayCat, eval.ActiveIDs) {
		t.Fatal("all-day item should be visible")
	}
	if !ItemVisibleAt(itemInherited, &breakfastCat, eval.ActiveIDs) {
		t.Fatal("breakfast category item should be visible at 09:30")
	}
	if ItemVisibleAt(itemOverrideLunch, &breakfastCat, eval.ActiveIDs) {
		t.Fatal("item overridden to lunch should not be visible at 09:30")
	}
	if ItemVisibleAt(itemInherited, &breakfastCat, evalOff.ActiveIDs) {
		t.Fatal("breakfast item should not be visible between shifts")
	}
}

func TestOverviewAndBranchScoping(t *testing.T) {
	// 1. Actor.Branch scoping rules:
	branchA := primitive.NewObjectID()
	branchB := primitive.NewObjectID()

	owner := Actor{Role: model.RoleOwner, BranchID: branchA}
	if got := owner.Branch(primitive.NilObjectID); !got.IsZero() {
		t.Fatalf("owner requesting all branches should get zero ObjectID, got %s", got.Hex())
	}
	if got := owner.Branch(branchB); got != branchB {
		t.Fatalf("owner requesting branchB should get branchB, got %s", got.Hex())
	}

	unassignedMgr := Actor{Role: model.RoleManager}
	if got := unassignedMgr.Branch(primitive.NilObjectID); !got.IsZero() {
		t.Fatalf("unassigned manager requesting all branches should get zero, got %s", got.Hex())
	}
	if got := unassignedMgr.Branch(branchB); got != branchB {
		t.Fatalf("unassigned manager requesting branchB should get branchB, got %s", got.Hex())
	}

	branchLockedMgr := Actor{Role: model.RoleManager, BranchID: branchA}
	if got := branchLockedMgr.Branch(primitive.NilObjectID); got != branchA {
		t.Fatalf("branch-locked manager requesting all branches must stay locked to branchA, got %s", got.Hex())
	}
	if got := branchLockedMgr.Branch(branchB); got != branchA {
		t.Fatalf("branch-locked manager requesting branchB must stay locked to branchA, got %s", got.Hex())
	}

	// 2. Delta calculations:
	if got := computeDeltaPct(150, 100); got != 50 {
		t.Fatalf("delta(150, 100) = %v, want 50", got)
	}
	if got := computeDeltaPct(75, 100); got != -25 {
		t.Fatalf("delta(75, 100) = %v, want -25", got)
	}
	if got := computeDeltaPct(200, 0); got != 100 {
		t.Fatalf("delta(200, 0) = %v, want 100", got)
	}
	if got := computeDeltaPct(0, 0); got != 0 {
		t.Fatalf("delta(0, 0) = %v, want 0", got)
	}

	// 3. Trend series: hourly for single day, daily for multi-day.
	loc := time.UTC
	dayStart := time.Date(2026, 12, 15, 0, 0, 0, 0, loc)
	dayEnd := dayStart.Add(24 * time.Hour)
	orders := []model.Order{
		{Status: model.OrderServed, PaymentStatus: model.PayPaid, PaymentMethod: "momo", Channel: "", Total: 5000, CreatedAt: dayStart.Add(10 * time.Hour)},
		{Status: model.OrderServed, PaymentStatus: model.PayPaid, PaymentMethod: "mobile_money", Channel: "walk_in", Total: 3000, CreatedAt: dayStart.Add(10*time.Hour + 20*time.Minute)},
		{Status: model.OrderServed, PaymentStatus: model.PayPaid, PaymentMethod: "cash", Channel: "phone", Total: 2000, CreatedAt: dayStart.Add(14 * time.Hour)},
		{Status: model.OrderCancelled, PaymentStatus: model.PayPending, Channel: "walk_in", Total: 9999, CreatedAt: dayStart.Add(14 * time.Hour)},
	}
	hourly, gran := buildTrendSeries(orders, dayStart, dayEnd, loc)
	if gran != "hour" || len(hourly) != 24 {
		t.Fatalf("hourly series = (%q, len=%d), want (hour, 24)", gran, len(hourly))
	}
	if hourly[10].Revenue != 8000 || hourly[10].Orders != 2 {
		t.Fatalf("hour 10 = %+v, want rev=8000 orders=2", hourly[10])
	}
	if hourly[14].Revenue != 2000 || hourly[14].Orders != 1 {
		t.Fatalf("hour 14 = %+v, want rev=2000 orders=1", hourly[14])
	}

	daily, dgran := buildTrendSeries(orders, dayStart.Add(-6*24*time.Hour), dayEnd, loc)
	if dgran != "day" || len(daily) != 7 {
		t.Fatalf("daily series = (%q, len=%d), want (day, 7)", dgran, len(daily))
	}
	if daily[6].Revenue != 10000 || daily[6].Orders != 3 {
		t.Fatalf("last day = %+v, want rev=10000 orders=3", daily[6])
	}

	// 4. Channel & payment breakdown normalization (cancelled excluded, momo merged into mobile_money).
	ch, pay := summarizeBreakdowns(orders)
	if len(ch) != 3 {
		t.Fatalf("expected 3 channels (qr, walk_in, phone), got %+v", ch)
	}
	if ch[0].Key != "qr" || ch[0].Revenue != 5000 {
		t.Fatalf("top channel = %+v, want qr 5000", ch[0])
	}
	if len(pay) != 2 || pay[0].Key != "mobile_money" || pay[0].Revenue != 8000 || pay[0].Orders != 2 {
		t.Fatalf("payment breakdown = %+v, want mobile_money 8000 (2 orders) + cash 2000", pay)
	}
}
