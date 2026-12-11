package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// BillingUsage reports live tenant resource counts against plan allowances.
type BillingUsage struct {
	Tables              int    `json:"tables"`
	MaxTables           int    `json:"maxTables"`
	Staff               int    `json:"staff"`
	MaxStaff            int    `json:"maxStaff"`
	Branches            int    `json:"branches"`
	IncludedBranches    int    `json:"includedBranches"`
	AllowedBranches     int    `json:"allowedBranches"`
	ExtraBranches       int    `json:"extraBranches"`
	MessageCredits      int    `json:"messageCredits"`
	MonthlyMessages     int    `json:"monthlyMessages"`
	MessagesUsedMonth   int    `json:"messagesUsedMonth"`
	MonthlyRemaining    int    `json:"monthlyRemaining"`
	ExtraMessageCredits int    `json:"extraMessageCredits"`
	MessageUsageMonth   string `json:"messageUsageMonth"`
}

// BillingOverview is the dashboard billing state, live usage, plan catalog, and invoice history.
type BillingOverview struct {
	Plan             string                 `json:"plan"`
	PlanName         string                 `json:"planName"`
	OnlineFeeBps     int                    `json:"onlineFeeBps"`
	BillingStatus    string                 `json:"billingStatus"`
	BillingInterval  string                 `json:"billingInterval"`
	TrialEndsAt      *time.Time             `json:"trialEndsAt,omitempty"`
	TrialDaysLeft    int                    `json:"trialDaysLeft"`
	CurrentPeriodEnd *time.Time             `json:"currentPeriodEnd,omitempty"`
	ExtraBranches    int                    `json:"extraBranches"`
	CardBrand        string                 `json:"cardBrand,omitempty"`
	CardLast4        string                 `json:"cardLast4,omitempty"`
	PaystackMode     string                 `json:"paystackMode"`
	Currency         string                 `json:"currency"`
	Usage            BillingUsage           `json:"usage"`
	Plans            []model.PlanSpec       `json:"plans"`
	Invoices         []model.BillingPayment `json:"invoices"`
}

// BillingCheckoutInput starts a Paystack subscription payment.
type BillingCheckoutInput struct {
	Plan          string `json:"plan"`
	Interval      string `json:"interval"`
	ExtraBranches int    `json:"extraBranches"`
	Channel       string `json:"channel"`
}

// BillingCheckoutStart is returned when initializing a Paystack billing transaction.
type BillingCheckoutStart struct {
	Reference        string `json:"reference"`
	AuthorizationURL string `json:"authorizationUrl"`
	Amount           int64  `json:"amount"`
	Currency         string `json:"currency"`
	Mock             bool   `json:"mock"`
}

func (s *Service) countBillingUsage(ctx context.Context, rest model.Restaurant) (BillingUsage, error) {
	spec := model.PlanSpecFor(rest.Plan)
	tables, err := s.c("tables").CountDocuments(ctx, bson.M{"restaurantId": rest.ID})
	if err != nil {
		return BillingUsage{}, err
	}
	staff, err := s.c("staff").CountDocuments(ctx, bson.M{"restaurantId": rest.ID, "active": true})
	if err != nil {
		return BillingUsage{}, err
	}
	branches, err := s.c("branches").CountDocuments(ctx, bson.M{"restaurantId": rest.ID})
	if err != nil {
		return BillingUsage{}, err
	}
	if err := s.ensureMessageMonth(ctx, &rest); err != nil {
		return BillingUsage{}, err
	}
	monthlyRem := spec.MonthlyMessages - rest.MessagesUsedMonth
	if monthlyRem < 0 {
		monthlyRem = 0
	}
	extra := rest.ExtraBranches
	if spec.ExtraBranchMonthlyGHS <= 0 || extra < 0 {
		extra = 0
	}
	return BillingUsage{
		Tables:              int(tables),
		MaxTables:           spec.MaxTables,
		Staff:               int(staff),
		MaxStaff:            spec.MaxStaff,
		Branches:            int(branches),
		IncludedBranches:    spec.IncludedBranches,
		AllowedBranches:     rest.AllowedBranches(),
		ExtraBranches:       extra,
		MessageCredits:      monthlyRem + rest.ExtraMessageCredits,
		MonthlyMessages:     spec.MonthlyMessages,
		MessagesUsedMonth:   rest.MessagesUsedMonth,
		MonthlyRemaining:    monthlyRem,
		ExtraMessageCredits: rest.ExtraMessageCredits,
		MessageUsageMonth:   rest.MessageUsageMonth,
	}, nil
}

func (s *Service) validateUsageFitsPlan(usage BillingUsage, plan string, extraBranches int) error {
	spec := model.PlanSpecFor(plan)
	if plan == model.PlanStarter && extraBranches > 0 {
		return E(400, "Extra branches are available on Growth and Pro (+GH₵ 99/month).")
	}
	if extraBranches < 0 || extraBranches > 100 {
		return E(400, "Choose between 0 and 100 extra branches.")
	}
	allowedBranches := spec.IncludedBranches
	if spec.ExtraBranchMonthlyGHS > 0 {
		allowedBranches += extraBranches
	}
	if usage.Tables > spec.MaxTables {
		return E(409, fmt.Sprintf("You currently have %d tables, which exceeds %s's limit of %d tables.", usage.Tables, spec.Name, spec.MaxTables))
	}
	if usage.Staff > spec.MaxStaff {
		return E(409, fmt.Sprintf("You currently have %d active staff logins, which exceeds %s's limit of %d.", usage.Staff, spec.Name, spec.MaxStaff))
	}
	if usage.Branches > allowedBranches {
		return E(409, fmt.Sprintf("You currently have %d branches, which exceeds %d covered branches on %s.", usage.Branches, allowedBranches, spec.Name))
	}
	return nil
}

// SubscriptionAmount calculates the exact GHS amount (in pesewas) for a plan, interval, and extra branches.
func SubscriptionAmount(plan, interval string, extraBranches int) int64 {
	spec := model.PlanSpecFor(plan)
	if extraBranches < 0 || spec.ExtraBranchMonthlyGHS <= 0 {
		extraBranches = 0
	}
	if interval == model.IntervalYearly {
		return spec.YearlyGHS + int64(extraBranches)*spec.ExtraBranchYearlyGHS
	}
	return spec.MonthlyGHS + int64(extraBranches)*spec.ExtraBranchMonthlyGHS
}

func (s *Service) buildBillingOverview(ctx context.Context, rest model.Restaurant, includeInvoices bool) (BillingOverview, error) {
	now := s.now()
	spec := model.PlanSpecFor(rest.Plan)
	usage, err := s.countBillingUsage(ctx, rest)
	if err != nil {
		return BillingOverview{}, err
	}
	status := rest.BillingStatus
	switch {
	case status == "":
		status = model.BillingActive
	case rest.IsTrialExpired(now):
		status = "trial_expired"
	case rest.IsPeriodExpired(now):
		status = model.BillingPastDue
	}
	interval := rest.BillingInterval
	if !model.ValidInterval(interval) {
		interval = model.IntervalMonthly
	}
	mode := "mock"
	if s.Pay != nil {
		mode = s.Pay.EffectiveMode()
	}
	invoices := []model.BillingPayment{}
	if includeInvoices {
		cur, err := s.c("billing_payments").Find(
			ctx,
			bson.M{"restaurantId": rest.ID},
			options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(20),
		)
		if err != nil {
			return BillingOverview{}, err
		}
		defer cur.Close(ctx)
		for cur.Next(ctx) {
			var bp model.BillingPayment
			if err := cur.Decode(&bp); err != nil {
				return BillingOverview{}, err
			}
			invoices = append(invoices, bp)
		}
	}
	extra := rest.ExtraBranches
	if spec.ExtraBranchMonthlyGHS <= 0 || extra < 0 {
		extra = 0
	}
	return BillingOverview{
		Plan:             rest.Plan,
		PlanName:         spec.Name,
		OnlineFeeBps:     spec.OnlineFeeBps,
		BillingStatus:    status,
		BillingInterval:  interval,
		TrialEndsAt:      rest.TrialEndsAt,
		TrialDaysLeft:    rest.TrialDaysRemaining(now),
		CurrentPeriodEnd: rest.CurrentPeriodEnd,
		ExtraBranches:    extra,
		CardBrand:        rest.PaystackCardBrand,
		CardLast4:        rest.PaystackCardLast4,
		PaystackMode:     mode,
		Currency:         "GHS",
		Usage:            usage,
		Plans:            model.AllPlans(),
		Invoices:         invoices,
	}, nil
}

// GetBilling returns current plan, trial/subscription status, usage bars, and invoices.
func (s *Service) GetBilling(ctx context.Context, actor Actor) (BillingOverview, error) {
	if err := actor.NeedAny(rbac.SettingsView, rbac.TablesView, rbac.StaffView, rbac.BranchesView); err != nil {
		return BillingOverview{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return BillingOverview{}, err
	}
	return s.buildBillingOverview(ctx, rest, actor.Can(rbac.SettingsView))
}

// SwitchTrialPlan lets a restaurant in an active 30-day free trial switch plans without a card.
func (s *Service) SwitchTrialPlan(ctx context.Context, actor Actor, plan, interval string) (BillingOverview, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return BillingOverview{}, err
	}
	plan = strings.ToLower(strings.TrimSpace(plan))
	if !model.ValidPlan(plan) {
		return BillingOverview{}, E(400, "Choose Starter, Growth, or Pro.")
	}
	interval = strings.ToLower(strings.TrimSpace(interval))
	if interval == "" {
		interval = model.IntervalMonthly
	}
	if !model.ValidInterval(interval) {
		return BillingOverview{}, E(400, "Choose monthly or yearly billing.")
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return BillingOverview{}, err
	}
	now := s.now()
	if rest.BillingStatus != model.BillingTrialing || rest.IsTrialExpired(now) {
		return BillingOverview{}, E(409, "Free plan switching is only available during your active 30-day free trial. Subscribe with Paystack to change plans.")
	}
	usage, err := s.countBillingUsage(ctx, rest)
	if err != nil {
		return BillingOverview{}, err
	}
	extra := rest.ExtraBranches
	if plan == model.PlanStarter {
		extra = 0
	}
	if err := s.validateUsageFitsPlan(usage, plan, extra); err != nil {
		return BillingOverview{}, err
	}
	spec := model.PlanSpecFor(plan)
	credits := rest.MessageCredits
	if spec.MonthlyMessages > credits || plan != rest.Plan {
		credits = spec.MonthlyMessages
	}
	set := bson.M{
		"plan":            plan,
		"onlineFeeBps":    spec.OnlineFeeBps,
		"billingInterval": interval,
		"extraBranches":   extra,
		"messageCredits":  credits,
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": set}); err != nil {
		return BillingOverview{}, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	rest.Plan = plan
	rest.OnlineFeeBps = spec.OnlineFeeBps
	rest.BillingInterval = interval
	rest.ExtraBranches = extra
	rest.MessageCredits = credits
	return s.buildBillingOverview(ctx, rest, true)
}

const fallbackBillingEmail = "billing@nibbl.menu"

// paystackEmailOK filters addresses Paystack rejects, such as reserved
// test domains (.test, .example, .local, .invalid, .localhost).
func paystackEmailOK(email string) bool {
	email = strings.ToLower(strings.TrimSpace(email))
	if !validEmail(email) {
		return false
	}
	for _, tld := range []string{".test", ".example", ".local", ".invalid", ".localhost"} {
		if strings.HasSuffix(email, tld) {
			return false
		}
	}
	return true
}

func (s *Service) billingEmail(ctx context.Context, actor Actor, rest model.Restaurant) string {
	if st, err := s.staffByID(ctx, actor.StaffID); err == nil && paystackEmailOK(st.Email) {
		return st.Email
	}
	if paystackEmailOK(rest.ContactEmail) {
		return rest.ContactEmail
	}
	return fallbackBillingEmail
}

// StartSubscriptionCheckout initializes a Paystack transaction for monthly or yearly subscription billing.
func (s *Service) StartSubscriptionCheckout(ctx context.Context, actor Actor, in BillingCheckoutInput) (BillingCheckoutStart, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return BillingCheckoutStart{}, err
	}
	plan := strings.ToLower(strings.TrimSpace(in.Plan))
	if !model.ValidPlan(plan) {
		return BillingCheckoutStart{}, E(400, "Choose Starter, Growth, or Pro.")
	}
	interval := strings.ToLower(strings.TrimSpace(in.Interval))
	if interval == "" {
		interval = model.IntervalMonthly
	}
	if !model.ValidInterval(interval) {
		return BillingCheckoutStart{}, E(400, "Choose monthly or yearly billing.")
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return BillingCheckoutStart{}, err
	}
	usage, err := s.countBillingUsage(ctx, rest)
	if err != nil {
		return BillingCheckoutStart{}, err
	}
	if err := s.validateUsageFitsPlan(usage, plan, in.ExtraBranches); err != nil {
		return BillingCheckoutStart{}, err
	}
	amount := SubscriptionAmount(plan, interval, in.ExtraBranches)
	now := s.now()
	ref := "sub_" + primitive.NewObjectID().Hex()
	bp := model.BillingPayment{
		ID:            primitive.NewObjectID(),
		RestaurantID:  rest.ID,
		Reference:     ref,
		Kind:          "subscription",
		Plan:          plan,
		Interval:      interval,
		ExtraBranches: in.ExtraBranches,
		Amount:        amount,
		Currency:      "GHS",
		Status:        model.PayPending,
		CreatedAt:     now,
	}
	if _, err := s.c("billing_payments").InsertOne(ctx, bp); err != nil {
		return BillingCheckoutStart{}, err
	}
	return s.initPaystackBilling(ctx, actor, rest, bp, in.Channel)
}

// StartExtraBranchesCheckout purchases additional branches (+GH₵ 99/mo or +GH₵ 990/yr each) on Growth or Pro.
func (s *Service) StartExtraBranchesCheckout(ctx context.Context, actor Actor, addBranches int, channel string) (BillingCheckoutStart, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return BillingCheckoutStart{}, err
	}
	if addBranches < 1 || addBranches > 50 {
		return BillingCheckoutStart{}, E(400, "Add between 1 and 50 extra branches at a time.")
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return BillingCheckoutStart{}, err
	}
	if rest.Plan == model.PlanStarter {
		return BillingCheckoutStart{}, planLimitErr("Extra branches are available on Growth and Pro (+GH₵ 99/month). Upgrade your plan first.")
	}
	interval := rest.BillingInterval
	if !model.ValidInterval(interval) {
		interval = model.IntervalMonthly
	}
	now := s.now()
	// If the restaurant hasn't activated a paid subscription yet, bundle the plan + extra branches together.
	if rest.BillingStatus != model.BillingActive || rest.IsPeriodExpired(now) {
		return s.StartSubscriptionCheckout(ctx, actor, BillingCheckoutInput{
			Plan:          rest.Plan,
			Interval:      interval,
			ExtraBranches: rest.ExtraBranches + addBranches,
			Channel:       channel,
		})
	}
	spec := model.PlanSpecFor(rest.Plan)
	unit := spec.ExtraBranchMonthlyGHS
	if interval == model.IntervalYearly {
		unit = spec.ExtraBranchYearlyGHS
	}
	amount := int64(addBranches) * unit
	ref := "sub_" + primitive.NewObjectID().Hex()
	bp := model.BillingPayment{
		ID:            primitive.NewObjectID(),
		RestaurantID:  rest.ID,
		Reference:     ref,
		Kind:          "extra_branches",
		Plan:          rest.Plan,
		Interval:      interval,
		ExtraBranches: rest.ExtraBranches + addBranches,
		AddedBranches: addBranches,
		Amount:        amount,
		Currency:      "GHS",
		Status:        model.PayPending,
		CreatedAt:     now,
	}
	if _, err := s.c("billing_payments").InsertOne(ctx, bp); err != nil {
		return BillingCheckoutStart{}, err
	}
	return s.initPaystackBilling(ctx, actor, rest, bp, channel)
}

// StartMessagePackCheckout purchases a prepaid bundle of extra non-expiring campaign/alert messages via Paystack.
func (s *Service) StartMessagePackCheckout(ctx context.Context, actor Actor, packID, channel string) (BillingCheckoutStart, error) {
	if err := actor.NeedAny(rbac.SettingsUpdate, rbac.CampaignsSend); err != nil {
		return BillingCheckoutStart{}, err
	}
	pack, ok := model.MessagePackByID(strings.TrimSpace(packID))
	if !ok {
		return BillingCheckoutStart{}, E(400, "Choose a valid extra message pack.")
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return BillingCheckoutStart{}, err
	}
	now := s.now()
	ref := "sub_" + primitive.NewObjectID().Hex()
	bp := model.BillingPayment{
		ID:             primitive.NewObjectID(),
		RestaurantID:   rest.ID,
		Reference:      ref,
		Kind:           "message_pack",
		Plan:           rest.Plan,
		Interval:       rest.BillingInterval,
		ExtraBranches:  rest.ExtraBranches,
		MessageCredits: pack.Messages,
		PackID:         pack.ID,
		Amount:         pack.PriceGHS,
		Currency:       "GHS",
		Status:         model.PayPending,
		CreatedAt:      now,
	}
	if _, err := s.c("billing_payments").InsertOne(ctx, bp); err != nil {
		return BillingCheckoutStart{}, err
	}
	return s.initPaystackBilling(ctx, actor, rest, bp, channel)
}

func (s *Service) initPaystackBilling(ctx context.Context, actor Actor, rest model.Restaurant, bp model.BillingPayment, channel string) (BillingCheckoutStart, error) {
	if s.Pay == nil || s.Pay.Mock() {
		return BillingCheckoutStart{
			Reference:        bp.Reference,
			AuthorizationURL: fmt.Sprintf("%s/pay/billing-return?reference=%s&mock=1", s.Cfg.AppBaseURL, bp.Reference),
			Amount:           bp.Amount,
			Currency:         bp.Currency,
			Mock:             true,
		}, nil
	}
	channels := []string{"card", "mobile_money"}
	switch channel {
	case "card":
		channels = []string{"card"}
	case "mobile_money":
		channels = []string{"mobile_money"}
	}
	callback := fmt.Sprintf("%s/pay/billing-return?reference=%s", s.Cfg.AppBaseURL, bp.Reference)
	email := s.billingEmail(ctx, actor, rest)
	in := pay.InitInput{
		Email:       email,
		Amount:      bp.Amount,
		Currency:    bp.Currency,
		Reference:   bp.Reference,
		CallbackURL: callback,
		Channels:    channels,
		Metadata: map[string]any{
			"kind":          bp.Kind,
			"restaurantId":  rest.ID.Hex(),
			"restaurant":    rest.Name,
			"plan":          bp.Plan,
			"interval":      bp.Interval,
			"extraBranches": bp.ExtraBranches,
		},
	}
	authURL, err := s.Pay.Initialize(ctx, in)
	if err != nil && email != fallbackBillingEmail && strings.Contains(strings.ToLower(err.Error()), "email") {
		// Paystack refused the address; retry once with a known-good one.
		in.Email = fallbackBillingEmail
		authURL, err = s.Pay.Initialize(ctx, in)
	}
	if err != nil {
		log.Printf("paystack billing initialize (%s): %v", bp.Reference, err)
		_, _ = s.c("billing_payments").UpdateByID(ctx, bp.ID, bson.M{"$set": bson.M{"status": "failed"}})
		return BillingCheckoutStart{}, E(502, "Paystack couldn't open checkout: "+err.Error())
	}
	return BillingCheckoutStart{
		Reference:        bp.Reference,
		AuthorizationURL: authURL,
		Amount:           bp.Amount,
		Currency:         bp.Currency,
	}, nil
}

// ConfirmBillingReference marks a billing payment successful and activates/extends the subscription.
func (s *Service) ConfirmBillingReference(ctx context.Context, reference, channel string, txMeta *pay.VerifiedTransaction) (model.Restaurant, error) {
	var updatedRest model.Restaurant
	err := s.tx(ctx, func(sc mongo.SessionContext) error {
		var bp model.BillingPayment
		err := s.c("billing_payments").FindOne(sc, bson.M{"reference": reference}).Decode(&bp)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return E(404, "We couldn't find that subscription payment.")
		}
		if err != nil {
			return err
		}
		var rest model.Restaurant
		if err := s.c("restaurants").FindOne(sc, bson.M{"_id": bp.RestaurantID}).Decode(&rest); err != nil {
			return err
		}
		rest.Normalize()
		if bp.Status == "success" {
			updatedRest = rest
			return nil
		}
		now := s.now()
		if channel == "" {
			channel = "card"
		}
		if _, err := s.c("billing_payments").UpdateByID(sc, bp.ID, bson.M{
			"$set": bson.M{"status": "success", "paidAt": now, "channel": channel},
		}); err != nil {
			return err
		}

		if bp.Kind == "message_pack" {
			add := bp.MessageCredits
			if add < 0 {
				add = 0
			}
			newExtra := rest.ExtraMessageCredits + add
			spec := model.PlanSpecFor(rest.Plan)
			monthlyRem := spec.MonthlyMessages - rest.MessagesUsedMonth
			if monthlyRem < 0 {
				monthlyRem = 0
			}
			newTotal := monthlyRem + newExtra
			set := bson.M{
				"extraMessageCredits": newExtra,
				"messageCredits":      newTotal,
			}
			if _, err := s.c("restaurants").UpdateByID(sc, rest.ID, bson.M{"$set": set}); err != nil {
				return err
			}
			rest.ExtraMessageCredits = newExtra
			rest.MessageCredits = newTotal
			updatedRest = rest
			return nil
		}

		spec := model.PlanSpecFor(bp.Plan)
		set := bson.M{
			"plan":            bp.Plan,
			"onlineFeeBps":    spec.OnlineFeeBps,
			"billingStatus":   model.BillingActive,
			"billingInterval": bp.Interval,
			"extraBranches":   bp.ExtraBranches,
		}
		if bp.Kind == "subscription" || rest.CurrentPeriodEnd == nil {
			base := now
			if rest.BillingStatus == model.BillingTrialing && rest.TrialEndsAt != nil && rest.TrialEndsAt.After(now) {
				base = *rest.TrialEndsAt
			} else if rest.BillingStatus == model.BillingActive && rest.CurrentPeriodEnd != nil && rest.CurrentPeriodEnd.After(now) && rest.Plan == bp.Plan && rest.BillingInterval == bp.Interval {
				base = *rest.CurrentPeriodEnd
			}
			var periodEnd time.Time
			if bp.Interval == model.IntervalYearly {
				periodEnd = base.AddDate(1, 0, 0)
			} else {
				periodEnd = base.AddDate(0, 1, 0)
			}
			set["currentPeriodEnd"] = periodEnd
			rest.CurrentPeriodEnd = &periodEnd

			credits := spec.MonthlyMessages
			if rest.MessageCredits > credits {
				credits = rest.MessageCredits
			}
			set["messageCredits"] = credits
			rest.MessageCredits = credits
		}
		if txMeta != nil {
			if txMeta.Customer.CustomerCode != "" {
				set["paystackCustomerCode"] = txMeta.Customer.CustomerCode
				rest.PaystackCustomerCode = txMeta.Customer.CustomerCode
			}
			if txMeta.Authorization.Reusable && txMeta.Authorization.AuthorizationCode != "" {
				set["paystackAuthCode"] = txMeta.Authorization.AuthorizationCode
				rest.PaystackAuthCode = txMeta.Authorization.AuthorizationCode
			}
			brand := strings.TrimSpace(txMeta.Authorization.Brand)
			if brand == "" {
				brand = strings.TrimSpace(txMeta.Authorization.CardType)
			}
			if brand != "" {
				set["paystackCardBrand"] = brand
				rest.PaystackCardBrand = brand
			}
			if txMeta.Authorization.Last4 != "" {
				set["paystackCardLast4"] = txMeta.Authorization.Last4
				rest.PaystackCardLast4 = txMeta.Authorization.Last4
			}
		}
		if _, err := s.c("restaurants").UpdateByID(sc, rest.ID, bson.M{"$set": set}); err != nil {
			return err
		}
		rest.Plan = bp.Plan
		rest.OnlineFeeBps = spec.OnlineFeeBps
		rest.BillingStatus = model.BillingActive
		rest.BillingInterval = bp.Interval
		rest.ExtraBranches = bp.ExtraBranches
		updatedRest = rest
		return nil
	})
	if err != nil {
		return model.Restaurant{}, err
	}
	s.invalidateRestaurant(ctx, updatedRest.ID)
	return updatedRest, nil
}

func (s *Service) applyBillingWebhook(ctx context.Context, reference string, amount int64, channel string) error {
	var bp model.BillingPayment
	err := s.c("billing_payments").FindOne(ctx, bson.M{"reference": reference}).Decode(&bp)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return E(404, "We couldn't find that subscription payment.")
	}
	if err != nil {
		return err
	}
	if amount != bp.Amount {
		return E(409, "The subscription payment amount doesn't match.")
	}
	_, err = s.ConfirmBillingReference(ctx, reference, channel, nil)
	return err
}

// VerifyBillingPayment verifies a subscription, extra-branch, or message-pack payment with Paystack.
func (s *Service) VerifyBillingPayment(ctx context.Context, actor Actor, reference string, completeMock bool) (BillingOverview, error) {
	if err := actor.NeedAny(rbac.SettingsView, rbac.CampaignsView); err != nil {
		return BillingOverview{}, err
	}
	reference = strings.TrimSpace(reference)
	if reference == "" {
		return BillingOverview{}, E(400, "Missing billing reference.")
	}
	var bp model.BillingPayment
	err := s.c("billing_payments").FindOne(ctx, bson.M{"reference": reference, "restaurantId": actor.RestaurantID}).Decode(&bp)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return BillingOverview{}, E(404, "We couldn't find that subscription payment.")
	}
	if err != nil {
		return BillingOverview{}, err
	}
	if bp.Status == "success" {
		rest, err := s.restaurant(ctx, actor.RestaurantID)
		if err != nil {
			return BillingOverview{}, err
		}
		return s.buildBillingOverview(ctx, rest, true)
	}
	if s.Pay == nil || s.Pay.Mock() {
		if completeMock && !s.Cfg.Production() {
			rest, err := s.ConfirmBillingReference(ctx, reference, "card", nil)
			if err != nil {
				return BillingOverview{}, err
			}
			return s.buildBillingOverview(ctx, rest, true)
		}
		rest, err := s.restaurant(ctx, actor.RestaurantID)
		if err != nil {
			return BillingOverview{}, err
		}
		return s.buildBillingOverview(ctx, rest, true)
	}
	tx, err := s.Pay.VerifyTransaction(ctx, reference)
	if err != nil {
		return BillingOverview{}, E(502, err.Error())
	}
	switch tx.Status {
	case "success":
		if tx.Amount != bp.Amount {
			return BillingOverview{}, E(409, "The subscription payment amount doesn't match.")
		}
		rest, err := s.ConfirmBillingReference(ctx, reference, tx.Channel, &tx)
		if err != nil {
			return BillingOverview{}, err
		}
		return s.buildBillingOverview(ctx, rest, true)
	case "failed", "abandoned", "reversed":
		_, _ = s.c("billing_payments").UpdateByID(ctx, bp.ID, bson.M{"$set": bson.M{"status": "failed"}})
		return BillingOverview{}, E(402, "That payment wasn't completed. Please try again.")
	default:
		return BillingOverview{}, E(202, "Waiting for Paystack confirmation…")
	}
}
