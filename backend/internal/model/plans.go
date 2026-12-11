package model

import "time"

const (
	BillingTrialing  = "trialing"
	BillingActive    = "active"
	BillingPastDue   = "past_due"
	BillingCancelled = "cancelled"

	IntervalMonthly = "monthly"
	IntervalYearly  = "yearly"

	TrialDays = 30

	ExtraBranchMonthlyGHS int64 = 9900
	ExtraBranchYearlyGHS  int64 = 99000
)

// PlanSpec defines the approved pricing, online order fee, and resource limits for a Nibbl plan.
type PlanSpec struct {
	ID                    string `json:"id"`
	Name                  string `json:"name"`
	MonthlyGHS            int64  `json:"monthlyGhs"`
	YearlyGHS             int64  `json:"yearlyGhs"`
	OnlineFeeBps          int    `json:"onlineFeeBps"`
	MaxTables             int    `json:"maxTables"`
	MaxStaff              int    `json:"maxStaff"`
	IncludedBranches      int    `json:"includedBranches"`
	ExtraBranchMonthlyGHS int64  `json:"extraBranchMonthlyGhs"`
	ExtraBranchYearlyGHS  int64  `json:"extraBranchYearlyGhs"`
	MonthlyMessages       int    `json:"monthlyMessages"`
	MessagesNote          string `json:"messagesNote"`
	CampaignsAllowed      bool   `json:"campaignsAllowed"`
}

var planCatalog = []PlanSpec{
	{
		ID:                    PlanStarter,
		Name:                  "Starter",
		MonthlyGHS:            14900,
		YearlyGHS:             149000,
		OnlineFeeBps:          150,
		MaxTables:             20,
		MaxStaff:              4,
		IncludedBranches:      1,
		ExtraBranchMonthlyGHS: 0,
		ExtraBranchYearlyGHS:  0,
		MonthlyMessages:       500,
		MessagesNote:          "500, alerts and login codes only",
		CampaignsAllowed:      false,
	},
	{
		ID:                    PlanGrowth,
		Name:                  "Growth",
		MonthlyGHS:            34900,
		YearlyGHS:             349000,
		OnlineFeeBps:          100,
		MaxTables:             70,
		MaxStaff:              15,
		IncludedBranches:      3,
		ExtraBranchMonthlyGHS: ExtraBranchMonthlyGHS,
		ExtraBranchYearlyGHS:  ExtraBranchYearlyGHS,
		MonthlyMessages:       1500,
		MessagesNote:          "1,500, campaigns included",
		CampaignsAllowed:      true,
	},
	{
		ID:                    PlanPro,
		Name:                  "Pro",
		MonthlyGHS:            74900,
		YearlyGHS:             749000,
		OnlineFeeBps:          75,
		MaxTables:             200,
		MaxStaff:              50,
		IncludedBranches:      15,
		ExtraBranchMonthlyGHS: ExtraBranchMonthlyGHS,
		ExtraBranchYearlyGHS:  ExtraBranchYearlyGHS,
		MonthlyMessages:       4000,
		MessagesNote:          "4,000, campaigns included",
		CampaignsAllowed:      true,
	},
}

// AllPlans returns a copy of the approved plan catalog in tier order.
func AllPlans() []PlanSpec {
	out := make([]PlanSpec, len(planCatalog))
	copy(out, planCatalog)
	return out
}

// ValidPlan reports whether plan is one of starter, growth, or pro.
func ValidPlan(plan string) bool {
	switch plan {
	case PlanStarter, PlanGrowth, PlanPro:
		return true
	default:
		return false
	}
}

// ValidInterval reports whether interval is monthly or yearly.
func ValidInterval(interval string) bool {
	return interval == IntervalMonthly || interval == IntervalYearly
}

// PlanSpecFor returns the specification for plan, defaulting to Starter.
func PlanSpecFor(plan string) PlanSpec {
	for _, p := range planCatalog {
		if p.ID == plan {
			return p
		}
	}
	return planCatalog[0]
}

// MessagePack is a prepaid bundle of extra non-expiring campaign & alert messages.
type MessagePack struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Messages    int    `json:"messages"`
	PriceGHS    int64  `json:"priceGhs"` // in pesewas
	PerUnitHint string `json:"perUnitHint"`
}

var messagePackCatalog = []MessagePack{
	{
		ID:          "pack_500",
		Name:        "500 extra messages",
		Messages:    500,
		PriceGHS:    3500,
		PerUnitHint: "GH₵ 0.07 / message",
	},
	{
		ID:          "pack_2000",
		Name:        "2,000 extra messages",
		Messages:    2000,
		PriceGHS:    12000,
		PerUnitHint: "GH₵ 0.06 / message",
	},
	{
		ID:          "pack_5000",
		Name:        "5,000 extra messages",
		Messages:    5000,
		PriceGHS:    25000,
		PerUnitHint: "GH₵ 0.05 / message",
	},
}

// AllMessagePacks returns a copy of the prepaid extra message packs.
func AllMessagePacks() []MessagePack {
	out := make([]MessagePack, len(messagePackCatalog))
	copy(out, messagePackCatalog)
	return out
}

// MessagePackByID looks up a prepaid extra message pack by ID.
func MessagePackByID(id string) (MessagePack, bool) {
	for _, p := range messagePackCatalog {
		if p.ID == id {
			return p, true
		}
	}
	return MessagePack{}, false
}

// AllowedBranches returns the total number of branches permitted for this restaurant.
func (r Restaurant) AllowedBranches() int {
	spec := PlanSpecFor(r.Plan)
	if spec.ExtraBranchMonthlyGHS <= 0 || r.ExtraBranches <= 0 {
		return spec.IncludedBranches
	}
	return spec.IncludedBranches + r.ExtraBranches
}

// IsTrialExpired reports whether the restaurant is on an expired free trial.
func (r Restaurant) IsTrialExpired(now time.Time) bool {
	return r.BillingStatus == BillingTrialing && r.TrialEndsAt != nil && now.After(*r.TrialEndsAt)
}

// IsPeriodExpired reports whether a paid subscription period has lapsed without renewal.
func (r Restaurant) IsPeriodExpired(now time.Time) bool {
	return (r.BillingStatus == BillingActive || r.BillingStatus == BillingPastDue) &&
		r.CurrentPeriodEnd != nil && now.After(*r.CurrentPeriodEnd)
}

// TrialDaysRemaining returns whole/rounded-up days left on an active free trial.
func (r Restaurant) TrialDaysRemaining(now time.Time) int {
	if r.BillingStatus != BillingTrialing || r.TrialEndsAt == nil || !r.TrialEndsAt.After(now) {
		return 0
	}
	rem := r.TrialEndsAt.Sub(now)
	days := int(rem / (24 * time.Hour))
	if rem%(24*time.Hour) > 0 {
		days++
	}
	return days
}
