package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// CleanPublicCode normalizes and validates a shareable promo code such as FRIDAY15.
func CleanPublicCode(raw string) (string, error) {
	code := strings.ToUpper(strings.TrimSpace(raw))
	if code == "" {
		return "", nil
	}
	if len(code) < 3 || len(code) > 24 {
		return "", E(400, "Promo codes must be between 3 and 24 characters.")
	}
	for _, r := range code {
		isLetter := r >= 'A' && r <= 'Z'
		isDigit := r >= '0' && r <= '9'
		if !isLetter && !isDigit && r != '-' && r != '_' {
			return "", E(400, "Promo codes can only use letters, numbers, dashes, or underscores.")
		}
	}
	return code, nil
}

func formatCouponOffer(kind string, value int64, currency string) string {
	if kind == "percent" {
		return fmt.Sprintf("%d%% off", value)
	}
	return money.Format(value, currency) + " off"
}

func formatCouponTerms(rest model.Restaurant, kind string, minSpend, maxDiscount int64, quiet, oneTime bool, maxUses, perGuestLimit int) string {
	terms := []string{}
	if quiet {
		if phrase := QuietPhrase(rest.QuietHours); phrase != "" {
			terms = append(terms, phrase)
		} else {
			terms = append(terms, "Quiet hours")
		}
	}
	if minSpend > 0 {
		terms = append(terms, "Min. spend "+money.Format(minSpend, rest.Currency))
	}
	if kind == "percent" && maxDiscount > 0 {
		terms = append(terms, "Up to "+money.Format(maxDiscount, rest.Currency)+" off")
	}
	if oneTime {
		terms = append(terms, "One use")
	} else {
		if perGuestLimit == 1 {
			terms = append(terms, "1 use per guest")
		} else if perGuestLimit > 1 {
			terms = append(terms, fmt.Sprintf("%d uses per guest", perGuestLimit))
		}
		if maxUses > 0 {
			terms = append(terms, fmt.Sprintf("First %d uses", maxUses))
		}
	}
	return strings.Join(terms, " · ")
}

func (s *Service) quoteCoupon(ctx context.Context, rest model.Restaurant, subtotal int64, raw string) (*model.CouponCode, int64, error) {
	return s.quoteCouponWithGuest(ctx, rest, subtotal, raw, primitive.NilObjectID)
}

func (s *Service) quoteCouponWithGuest(ctx context.Context, rest model.Restaurant, subtotal int64, raw string, guestID primitive.ObjectID) (*model.CouponCode, int64, error) {
	code := strings.ToUpper(strings.TrimSpace(raw))
	if code == "" {
		return nil, 0, E(400, "Enter a coupon code.")
	}
	var doc model.CouponCode
	err := s.c("coupon_codes").FindOne(ctx, bson.M{"restaurantId": rest.ID, "code": code}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, 0, E(404, "That coupon code doesn't match. Check it and try again.")
	}
	if err != nil {
		return nil, 0, err
	}
	if doc.Status == model.CouponRevoked {
		return nil, 0, E(409, "This coupon is no longer active.")
	}
	if doc.OneTime {
		if doc.Status == model.CouponRedeemed || doc.Status == model.CouponReserved {
			return nil, 0, E(409, "This coupon has already been used.")
		}
	} else {
		if !doc.CouponID.IsZero() {
			var offer model.Coupon
			if err := s.c("coupons").FindOne(ctx, bson.M{"_id": doc.CouponID, "restaurantId": rest.ID}).Decode(&offer); err == nil && !offer.Active {
				return nil, 0, E(409, "This promo code is currently paused.")
			}
		}
		if doc.MaxUses > 0 && doc.UsedCount >= doc.MaxUses {
			return nil, 0, E(409, "This promo code has reached its usage limit.")
		}
		if doc.PerGuestLimit > 0 && !guestID.IsZero() {
			usedByGuest, err := s.c("orders").CountDocuments(ctx, bson.M{
				"restaurantId":   rest.ID,
				"guestProfileId": guestID,
				"couponCodeId":   doc.ID,
				"status":         bson.M{"$ne": model.OrderCancelled},
			})
			if err != nil {
				return nil, 0, err
			}
			if int(usedByGuest) >= doc.PerGuestLimit {
				return nil, 0, E(409, "You've already used this promo code.")
			}
		}
	}
	if !doc.ExpiresAt.IsZero() && !s.now().Before(doc.ExpiresAt) {
		return nil, 0, E(409, "This coupon has expired.")
	}
	if subtotal < doc.MinSpend {
		return nil, 0, E(409, "Add a little more to use this coupon. Minimum spend is "+money.Format(doc.MinSpend, rest.Currency)+".")
	}
	if doc.QuietOnly && !InQuiet(rest.QuietHours, rest.Timezone, s.now()) {
		when := QuietPhrase(rest.QuietHours)
		if when == "" {
			when = doc.Terms
		}
		return nil, 0, E(409, "This coupon is for a quiet hour. It's ready "+when+".")
	}
	return &doc, money.DiscountCapped(subtotal, doc.Kind, doc.Value, doc.MaxDiscount), nil
}

type CouponPreview struct {
	Code          string `json:"code"`
	Offer         string `json:"offer"`
	Terms         string `json:"terms"`
	Kind          string `json:"kind"`
	Value         int64  `json:"value"`
	MaxDiscount   int64  `json:"maxDiscount"`
	Discount      int64  `json:"discount"`
	Subtotal      int64  `json:"subtotal"`
	ServiceCharge int64  `json:"serviceCharge"`
	Tax           int64  `json:"tax"`
	Total         int64  `json:"total"`
}

func (s *Service) PreviewCoupon(ctx context.Context, token, rawCode string, guestID primitive.ObjectID) (CouponPreview, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return CouponPreview{}, err
	}
	cart, err := s.cartFor(ctx, tc)
	if err != nil {
		return CouponPreview{}, err
	}
	if len(cart.Lines) == 0 {
		return CouponPreview{}, E(400, "Add an item to your order before applying a coupon.")
	}
	var subtotal int64
	for _, ln := range cart.Lines {
		item, err := s.loadItem(ctx, tc.Restaurant.ID, ln.ItemID)
		if err != nil {
			return CouponPreview{}, err
		}
		picks := make([]ModPick, 0, len(ln.Modifiers))
		for _, m := range ln.Modifiers {
			picks = append(picks, ModPick{GroupID: m.GroupID, OptionID: m.OptionID})
		}
		re, err := s.priceLine(item, ln.Qty, picks, ln.Notes)
		if err != nil {
			return CouponPreview{}, err
		}
		subtotal += re.LineTotal
	}
	doc, discount, err := s.quoteCouponWithGuest(ctx, tc.Restaurant, subtotal, rawCode, guestID)
	if err != nil {
		return CouponPreview{}, err
	}
	totals := money.Compute(subtotal, discount, tc.Restaurant.ServiceChargeBps, tc.Restaurant.TaxBps)
	return CouponPreview{
		Code:          doc.Code,
		Offer:         doc.Offer,
		Terms:         doc.Terms,
		Kind:          doc.Kind,
		Value:         doc.Value,
		MaxDiscount:   doc.MaxDiscount,
		Discount:      totals.Discount,
		Subtotal:      totals.Subtotal,
		ServiceCharge: totals.Service,
		Tax:           totals.Tax,
		Total:         totals.Total,
	}, nil
}

func (s *Service) issueNextCoupon(ctx context.Context, rest model.Restaurant, order model.Order, profile model.GuestProfile, hasGuest bool, now time.Time) (model.CouponCode, error) {
	if rest.WelcomeDisabled {
		return model.CouponCode{}, nil
	}
	percent := rest.WelcomePercent
	if percent <= 0 {
		percent = 10
	}
	source := "welcome"
	quiet := rest.WelcomeQuiet && model.PlanAtLeast(rest.Plan, model.PlanPro)
	if hasGuest && model.PlanAtLeast(rest.Plan, model.PlanPro) && rest.StreakVisits > 0 {
		start, end := monthBounds(now, rest.Timezone)
		n, err := s.c("orders").CountDocuments(ctx, bson.M{
			"guestProfileId": profile.ID,
			"paymentStatus":  model.PayPaid,
			"paidAt":         bson.M{"$gte": start, "$lt": end},
		})
		if err != nil {
			return model.CouponCode{}, err
		}
		// The order being paid is not marked paid yet, so add it.
		if int(n)+1 >= rest.StreakVisits && rest.StreakPercent > percent {
			percent = rest.StreakPercent
			source = "streak"
			quiet = false
		}
	}
	offer := fmt.Sprintf("%d%% off", percent)
	return s.insertCode(ctx, rest, profile, hasGuest, "percent", int64(percent), rest.WelcomeMinSpend, rest.WelcomeMaxDiscount, quiet, source, offer, rest.WelcomeDays, now)
}

func (s *Service) insertCode(ctx context.Context, rest model.Restaurant, profile model.GuestProfile, hasGuest bool, kind string, value, minSpend, maxDiscount int64, quiet bool, source, offer string, validDays int, now time.Time) (model.CouponCode, error) {
	days := validDays
	if days <= 0 {
		days = rest.WelcomeDays
	}
	if days <= 0 {
		days = 30
	}
	terms := formatCouponTerms(rest, kind, minSpend, maxDiscount, quiet, true, 0, 0)
	var lastErr error
	for i := 0; i < 6; i++ {
		code := randomCode(3) + "-" + randomCode(4)
		doc := model.CouponCode{
			ID:           primitive.NewObjectID(),
			RestaurantID: rest.ID,
			Code:         code,
			Kind:         kind,
			Value:        value,
			MinSpend:     minSpend,
			MaxDiscount:  maxDiscount,
			QuietOnly:    quiet,
			OneTime:      true,
			Offer:        offer,
			Terms:        terms,
			Status:       model.CouponIssued,
			ExpiresAt:    now.Add(time.Duration(days) * 24 * time.Hour),
			CreatedAt:    now,
			Source:       source,
		}
		if hasGuest {
			doc.GuestProfileID = profile.ID
			doc.GuestName = profile.Name
		}
		_, err := s.c("coupon_codes").InsertOne(ctx, doc)
		if mongo.IsDuplicateKeyError(err) {
			lastErr = err
			continue
		}
		return doc, err
	}
	if lastErr == nil {
		lastErr = errors.New("could not allocate a coupon code")
	}
	return model.CouponCode{}, lastErr
}

func monthBounds(now time.Time, tz string) (time.Time, time.Time) {
	loc := locOf(tz)
	lt := now.In(loc)
	start := time.Date(lt.Year(), lt.Month(), 1, 0, 0, 0, 0, loc)
	return start.UTC(), start.AddDate(0, 1, 0).UTC()
}

func (s *Service) scheduleWinback(ctx context.Context, rest model.Restaurant, profile model.GuestProfile, order model.Order, issued model.CouponCode, now time.Time) error {
	if issued.Code == "" {
		return nil
	}
	base := map[string]string{
		"profileId":      profile.ID.Hex(),
		"orderId":        order.ID.Hex(),
		"name":           profile.Name,
		"restaurantName": rest.Name,
		"couponCode":     issued.Code,
		"phone":          profile.Phone,
		"email":          profile.Email,
		"unsub":          profile.UnsubToken,
	}
	jobs := []any{
		model.Job{ID: primitive.NewObjectID(), RestaurantID: rest.ID, Type: "winback.day1", RunAt: now.Add(s.Cfg.WinbackDay1), Payload: base, Status: "pending", CreatedAt: now},
		model.Job{ID: primitive.NewObjectID(), RestaurantID: rest.ID, Type: "winback.day7", RunAt: now.Add(s.Cfg.WinbackDay7), Payload: base, Status: "pending", CreatedAt: now},
		model.Job{ID: primitive.NewObjectID(), RestaurantID: rest.ID, Type: "winback.day21", RunAt: now.Add(s.Cfg.WinbackDay21), Payload: base, Status: "pending", CreatedAt: now},
	}
	_, err := s.c("jobs").InsertMany(ctx, jobs)
	return err
}

type CouponInput struct {
	Name          string     `json:"name"`
	Kind          string     `json:"kind"`
	Value         int64      `json:"value"`
	MinSpend      int64      `json:"minSpend"`
	MaxDiscount   int64      `json:"maxDiscount"`
	PublicCode    string     `json:"publicCode"`
	MaxUses       int        `json:"maxUses"`
	PerGuestLimit int        `json:"perGuestLimit"`
	ExpiresAt     *time.Time `json:"expiresAt"`
	OneTime       bool       `json:"oneTime"`
	QuietOnly     bool       `json:"quietOnly"`
	Active        bool       `json:"active"`
}

func validateCouponInput(rest model.Restaurant, in *CouponInput) error {
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		return E(400, "Give the coupon a name.")
	}
	if in.Kind != "percent" && in.Kind != "fixed" {
		return E(400, "Choose a percentage or a fixed amount.")
	}
	if in.Value <= 0 {
		return E(400, "Set the discount above zero.")
	}
	if in.Kind == "percent" && in.Value > 100 {
		return E(400, "Percentage discounts must be between 1% and 100%.")
	}
	if in.MinSpend < 0 {
		return E(400, "Minimum spend cannot be negative.")
	}
	if in.MaxDiscount < 0 {
		return E(400, "Maximum discount cap cannot be negative.")
	}
	if in.Kind != "percent" {
		in.MaxDiscount = 0
	}
	if in.MaxUses < 0 || in.PerGuestLimit < 0 {
		return E(400, "Usage limits cannot be negative.")
	}
	code, err := CleanPublicCode(in.PublicCode)
	if err != nil {
		return err
	}
	in.PublicCode = code
	if in.PublicCode != "" {
		in.OneTime = false
	}
	return nil
}

func (s *Service) syncPromoCode(ctx context.Context, rest model.Restaurant, offer model.Coupon, prevPublicCode string) error {
	var existing model.CouponCode
	hasExisting := s.c("coupon_codes").FindOne(ctx, bson.M{
		"restaurantId": rest.ID,
		"couponId":     offer.ID,
		"oneTime":      false,
	}).Decode(&existing) == nil

	if offer.PublicCode == "" {
		if hasExisting {
			now := s.now()
			_, err := s.c("coupon_codes").UpdateByID(ctx, existing.ID, bson.M{
				"$set": bson.M{"status": model.CouponRevoked, "revokedAt": now},
			})
			return err
		}
		return nil
	}

	// Ensure no other code in this restaurant uses the same code string.
	dupFilter := bson.M{"restaurantId": rest.ID, "code": offer.PublicCode}
	if hasExisting {
		dupFilter["_id"] = bson.M{"$ne": existing.ID}
	}
	if n, err := s.c("coupon_codes").CountDocuments(ctx, dupFilter); err != nil {
		return err
	} else if n > 0 {
		return E(409, "That promo code is already in use. Choose a different code.")
	}

	var expiresAt time.Time
	if offer.ExpiresAt != nil {
		expiresAt = *offer.ExpiresAt
	}
	offerLabel := formatCouponOffer(offer.Kind, offer.Value, rest.Currency)
	terms := formatCouponTerms(rest, offer.Kind, offer.MinSpend, offer.MaxDiscount, offer.QuietOnly, false, offer.MaxUses, offer.PerGuestLimit)
	status := model.CouponIssued
	if !offer.Active {
		status = model.CouponRevoked
	} else if offer.MaxUses > 0 && existing.UsedCount >= offer.MaxUses {
		status = model.CouponRedeemed
	}

	if hasExisting {
		set := bson.M{
			"code":          offer.PublicCode,
			"kind":          offer.Kind,
			"value":         offer.Value,
			"minSpend":      offer.MinSpend,
			"maxDiscount":   offer.MaxDiscount,
			"maxUses":       offer.MaxUses,
			"perGuestLimit": offer.PerGuestLimit,
			"quietOnly":     offer.QuietOnly,
			"oneTime":       false,
			"offer":         offerLabel,
			"terms":         terms,
			"status":        status,
			"expiresAt":     expiresAt,
		}
		upd := bson.M{"$set": set}
		if status == model.CouponRevoked {
			set["revokedAt"] = s.now()
		} else {
			upd["$unset"] = bson.M{"revokedAt": ""}
		}
		_, err := s.c("coupon_codes").UpdateByID(ctx, existing.ID, upd)
		return err
	}

	doc := model.CouponCode{
		ID:            primitive.NewObjectID(),
		RestaurantID:  rest.ID,
		CouponID:      offer.ID,
		Code:          offer.PublicCode,
		Kind:          offer.Kind,
		Value:         offer.Value,
		MinSpend:      offer.MinSpend,
		MaxDiscount:   offer.MaxDiscount,
		MaxUses:       offer.MaxUses,
		PerGuestLimit: offer.PerGuestLimit,
		QuietOnly:     offer.QuietOnly,
		OneTime:       false,
		Offer:         offerLabel,
		Terms:         terms,
		Status:        status,
		ExpiresAt:     expiresAt,
		CreatedAt:     s.now(),
		Source:        "promo",
	}
	_, err := s.c("coupon_codes").InsertOne(ctx, doc)
	if mongo.IsDuplicateKeyError(err) {
		return E(409, "That promo code is already in use. Choose a different code.")
	}
	_ = prevPublicCode
	return err
}

func (s *Service) CreateCoupon(ctx context.Context, actor Actor, in CouponInput) (model.Coupon, error) {
	if err := actor.Need(rbac.CouponsCreate); err != nil {
		return model.Coupon{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Coupon{}, err
	}
	if in.QuietOnly {
		if err := s.requirePlan(rest, model.PlanPro); err != nil {
			return model.Coupon{}, err
		}
	}
	if err := validateCouponInput(rest, &in); err != nil {
		return model.Coupon{}, err
	}
	if in.PublicCode != "" {
		if n, err := s.c("coupon_codes").CountDocuments(ctx, bson.M{"restaurantId": rest.ID, "code": in.PublicCode}); err != nil {
			return model.Coupon{}, err
		} else if n > 0 {
			return model.Coupon{}, E(409, "That promo code is already in use. Choose a different code.")
		}
	}
	doc := model.Coupon{
		ID:            primitive.NewObjectID(),
		RestaurantID:  actor.RestaurantID,
		Name:          in.Name,
		Kind:          in.Kind,
		Value:         in.Value,
		MinSpend:      in.MinSpend,
		MaxDiscount:   in.MaxDiscount,
		PublicCode:    in.PublicCode,
		MaxUses:       in.MaxUses,
		PerGuestLimit: in.PerGuestLimit,
		ExpiresAt:     in.ExpiresAt,
		OneTime:       in.OneTime,
		QuietOnly:     in.QuietOnly,
		Active:        in.Active,
		Source:        "manual",
		CreatedAt:     s.now(),
	}
	if doc.PublicCode != "" {
		doc.Source = "promo"
	}
	if _, err := s.c("coupons").InsertOne(ctx, doc); err != nil {
		return model.Coupon{}, err
	}
	if doc.PublicCode != "" {
		if err := s.syncPromoCode(ctx, rest, doc, ""); err != nil {
			_, _ = s.c("coupons").DeleteOne(ctx, bson.M{"_id": doc.ID})
			return model.Coupon{}, err
		}
	}
	return doc, nil
}

func (s *Service) ListCoupons(ctx context.Context, actor Actor) ([]model.Coupon, error) {
	if err := actor.Need(rbac.CouponsView); err != nil {
		return nil, err
	}
	return listAll[model.Coupon](ctx, s.c("coupons"), bson.M{"restaurantId": actor.RestaurantID})
}

func (s *Service) ListCouponCodes(ctx context.Context, actor Actor) ([]model.CouponCode, error) {
	if err := actor.Need(rbac.CouponsView); err != nil {
		return nil, err
	}
	return listAll[model.CouponCode](ctx, s.c("coupon_codes"), bson.M{"restaurantId": actor.RestaurantID})
}

func (s *Service) UpdateCoupon(ctx context.Context, actor Actor, id primitive.ObjectID, in CouponInput) (model.Coupon, error) {
	if err := actor.Need(rbac.CouponsUpdate); err != nil {
		return model.Coupon{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Coupon{}, err
	}
	var doc model.Coupon
	err = s.c("coupons").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return doc, E(404, "We couldn't find that coupon.")
	}
	if err != nil {
		return doc, err
	}
	if in.QuietOnly {
		if err := s.requirePlan(rest, model.PlanPro); err != nil {
			return doc, err
		}
	}
	if err := validateCouponInput(rest, &in); err != nil {
		return doc, err
	}
	prevCode := doc.PublicCode
	doc.Name = in.Name
	doc.Kind = in.Kind
	doc.Value = in.Value
	doc.MinSpend = in.MinSpend
	doc.MaxDiscount = in.MaxDiscount
	doc.PublicCode = in.PublicCode
	doc.MaxUses = in.MaxUses
	doc.PerGuestLimit = in.PerGuestLimit
	doc.ExpiresAt = in.ExpiresAt
	doc.OneTime = in.OneTime
	doc.QuietOnly = in.QuietOnly
	doc.Active = in.Active
	if doc.PublicCode != "" {
		doc.Source = "promo"
	}
	if err := s.syncPromoCode(ctx, rest, doc, prevCode); err != nil {
		return doc, err
	}
	_, err = s.c("coupons").ReplaceOne(ctx, bson.M{"_id": id}, doc)
	return doc, err
}

type IssueCodeInput struct {
	GuestID primitive.ObjectID
	Channel string // "", "sms", "whatsapp", "email"
	Phone   string
	Email   string
	Note    string
}

type IssueCodeResult struct {
	Code      model.CouponCode `json:"code"`
	ShareURL  string           `json:"shareUrl"`
	Delivered bool             `json:"delivered"`
	Channel   string           `json:"channel,omitempty"`
	To        string           `json:"to,omitempty"`
	Warning   string           `json:"warning,omitempty"`
}

func (s *Service) IssueManualCode(ctx context.Context, actor Actor, couponID primitive.ObjectID, guestID primitive.ObjectID) (model.CouponCode, error) {
	res, err := s.IssueManualCodeWithDelivery(ctx, actor, couponID, IssueCodeInput{GuestID: guestID})
	return res.Code, err
}

func (s *Service) IssueManualCodeWithDelivery(ctx context.Context, actor Actor, couponID primitive.ObjectID, in IssueCodeInput) (IssueCodeResult, error) {
	if err := actor.Need(rbac.CouponsIssue); err != nil {
		return IssueCodeResult{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return IssueCodeResult{}, err
	}
	var def model.Coupon
	err = s.c("coupons").FindOne(ctx, bson.M{"_id": couponID, "restaurantId": actor.RestaurantID}).Decode(&def)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return IssueCodeResult{}, E(404, "We couldn't find that coupon.")
	}
	if err != nil {
		return IssueCodeResult{}, err
	}
	if def.QuietOnly {
		if err := s.requirePlan(rest, model.PlanPro); err != nil {
			return IssueCodeResult{}, err
		}
	}
	var profile model.GuestProfile
	has := false
	if !in.GuestID.IsZero() {
		if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": in.GuestID, "restaurantId": actor.RestaurantID}).Decode(&profile); err != nil {
			return IssueCodeResult{}, E(404, "We couldn't find that customer.")
		}
		has = true
	}
	offer := formatCouponOffer(def.Kind, def.Value, rest.Currency)
	code, err := s.insertCode(ctx, rest, profile, has, def.Kind, def.Value, def.MinSpend, def.MaxDiscount, def.QuietOnly, "manual", offer, 0, s.now())
	if err != nil {
		return IssueCodeResult{}, err
	}
	code.CouponID = def.ID
	set := bson.M{"couponId": def.ID}
	if def.ExpiresAt != nil {
		code.ExpiresAt = *def.ExpiresAt
		set["expiresAt"] = code.ExpiresAt
	}
	_, _ = s.c("coupon_codes").UpdateByID(ctx, code.ID, bson.M{"$set": set})

	shareURL := s.Cfg.AppBaseURL + "/c/" + code.Code
	out := IssueCodeResult{Code: code, ShareURL: shareURL}
	ch := strings.ToLower(strings.TrimSpace(in.Channel))
	if ch != "" && ch != "none" {
		delivered, to, warn := s.deliverCouponMessage(ctx, rest, profile, has, code, shareURL, ch, in.Phone, in.Email, in.Note, "coupon")
		out.Delivered = delivered
		out.Channel = ch
		out.To = to
		out.Warning = warn
	}
	return out, nil
}

func (s *Service) deliverCouponMessage(
	ctx context.Context,
	rest model.Restaurant,
	profile model.GuestProfile,
	hasGuest bool,
	code model.CouponCode,
	shareURL, channel, phoneOverride, emailOverride, note, kind string,
) (bool, string, string) {
	name := strings.TrimSpace(profile.Name)
	if name == "" {
		name = "there"
	}
	phone := strings.TrimSpace(phoneOverride)
	if phone == "" && hasGuest {
		phone = strings.TrimSpace(profile.Phone)
	}
	email := strings.TrimSpace(emailOverride)
	if email == "" && hasGuest {
		email = strings.TrimSpace(profile.Email)
	}
	unsub := ""
	if hasGuest && profile.UnsubToken != "" {
		unsub = s.Cfg.AppBaseURL + "/unsubscribe/" + profile.UnsubToken
	}

	noteText := strings.TrimSpace(note)
	if noteText == "" {
		if kind == "recovery" {
			noteText = fmt.Sprintf("We're sorry your last visit at %s wasn't our best. Please accept %s on your next order with us.", rest.Name, code.Offer)
		} else {
			noteText = fmt.Sprintf("Here's %s for your next visit to %s.", code.Offer, rest.Name)
		}
	}

	switch channel {
	case "email":
		if email == "" {
			return false, "", "No email address on file — share the link or code manually."
		}
		m := s.brand().GuestWinback(
			messaging.Person{Name: profile.Name, Email: email},
			rest.Name, kind, noteText, code.Code, shareURL, unsub,
		)
		if err := s.sendGuestEmail(ctx, rest, profile.ID, primitive.NilObjectID, email, m); err != nil {
			return false, email, "Coupon created, but email delivery failed: " + err.Error()
		}
		return true, email, ""
	case "sms", "whatsapp":
		if phone == "" {
			return false, "", "No phone number on file — share the link or code manually."
		}
		if _, err := s.consumeMessageAllowance(ctx, &rest, 1, false); err != nil {
			return false, phone, "Coupon created, but message was not sent: " + err.Error()
		}
		body := fmt.Sprintf("Hi %s — %s Use code %s (%s). %s", name, noteText, code.Code, code.Offer, shareURL)
		if unsub != "" {
			body += "\nUnsubscribe: " + unsub
		}
		var tpl *messaging.Template
		if channel == "whatsapp" {
			tpl = &messaging.Template{
				Name:       s.Cfg.WhatsAppTplWinback,
				Language:   s.Cfg.WhatsAppTemplateLang,
				Parameters: []string{name, rest.Name, code.Code},
			}
		}
		if err := s.deliverRich(ctx, model.Message{
			RestaurantID:   rest.ID,
			GuestProfileID: profile.ID,
			Channel:        channel,
			To:             phone,
			Body:           body,
			Kind:           kind,
		}, tpl); err != nil {
			return false, phone, "Coupon created, but delivery failed: " + err.Error()
		}
		return true, phone, ""
	default:
		return false, "", ""
	}
}

func (s *Service) RevokeCouponCode(ctx context.Context, actor Actor, codeID primitive.ObjectID) (model.CouponCode, error) {
	if err := actor.Need(rbac.CouponsUpdate); err != nil {
		return model.CouponCode{}, err
	}
	var doc model.CouponCode
	err := s.c("coupon_codes").FindOne(ctx, bson.M{"_id": codeID, "restaurantId": actor.RestaurantID}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return doc, E(404, "We couldn't find that coupon code.")
	}
	if err != nil {
		return doc, err
	}
	if doc.OneTime && doc.Status == model.CouponRedeemed {
		return doc, E(409, "This code has already been redeemed.")
	}
	now := s.now()
	doc.Status = model.CouponRevoked
	doc.RevokedAt = &now
	if _, err := s.c("coupon_codes").UpdateByID(ctx, doc.ID, bson.M{
		"$set": bson.M{"status": model.CouponRevoked, "revokedAt": now},
	}); err != nil {
		return doc, err
	}
	if !doc.OneTime && !doc.CouponID.IsZero() {
		_, _ = s.c("coupons").UpdateByID(ctx, doc.CouponID, bson.M{"$set": bson.M{"active": false}})
	}
	return doc, nil
}

type AutoRewardsConfig struct {
	WelcomeDisabled    bool  `json:"welcomeDisabled"`
	WelcomePercent     int   `json:"welcomePercent"`
	WelcomeMinSpend    int64 `json:"welcomeMinSpend"`
	WelcomeMaxDiscount int64 `json:"welcomeMaxDiscount"`
	WelcomeDays        int   `json:"welcomeDays"`
	WelcomeQuiet       bool  `json:"welcomeQuiet"`
	StreakVisits       int   `json:"streakVisits"`
	StreakPercent      int   `json:"streakPercent"`
}

func autoRewardsFromRestaurant(r model.Restaurant) AutoRewardsConfig {
	pct := r.WelcomePercent
	if pct <= 0 {
		pct = 10
	}
	days := r.WelcomeDays
	if days <= 0 {
		days = 30
	}
	return AutoRewardsConfig{
		WelcomeDisabled:    r.WelcomeDisabled,
		WelcomePercent:     pct,
		WelcomeMinSpend:    r.WelcomeMinSpend,
		WelcomeMaxDiscount: r.WelcomeMaxDiscount,
		WelcomeDays:        days,
		WelcomeQuiet:       r.WelcomeQuiet,
		StreakVisits:       r.StreakVisits,
		StreakPercent:      r.StreakPercent,
	}
}

func (s *Service) UpdateAutoRewards(ctx context.Context, actor Actor, in AutoRewardsConfig) (AutoRewardsConfig, error) {
	if err := actor.Need(rbac.CouponsUpdate); err != nil {
		return AutoRewardsConfig{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return AutoRewardsConfig{}, err
	}
	if in.WelcomePercent < 1 || in.WelcomePercent > 100 {
		return AutoRewardsConfig{}, E(400, "Welcome discount must be between 1% and 100%.")
	}
	if in.WelcomeDays < 1 || in.WelcomeDays > 365 {
		return AutoRewardsConfig{}, E(400, "Coupon expiry must be between 1 and 365 days.")
	}
	if in.WelcomeMinSpend < 0 || in.WelcomeMaxDiscount < 0 {
		return AutoRewardsConfig{}, E(400, "Spend and discount caps cannot be negative.")
	}
	if in.StreakVisits < 0 || in.StreakPercent < 0 || in.StreakPercent > 100 {
		return AutoRewardsConfig{}, E(400, "Check the loyalty streak numbers and try again.")
	}
	pro := model.PlanAtLeast(rest.Plan, model.PlanPro)
	if !pro {
		if in.WelcomeQuiet {
			return AutoRewardsConfig{}, s.requirePlan(rest, model.PlanPro)
		}
		if in.StreakVisits > 0 && (in.StreakVisits != rest.StreakVisits || in.StreakPercent != rest.StreakPercent) {
			return AutoRewardsConfig{}, s.requirePlan(rest, model.PlanPro)
		}
	}
	set := bson.M{
		"welcomeDisabled":    in.WelcomeDisabled,
		"welcomePercent":     in.WelcomePercent,
		"welcomeMinSpend":    in.WelcomeMinSpend,
		"welcomeMaxDiscount": in.WelcomeMaxDiscount,
		"welcomeDays":        in.WelcomeDays,
		"welcomeQuiet":       in.WelcomeQuiet && pro,
	}
	if pro {
		set["streakVisits"] = in.StreakVisits
		set["streakPercent"] = in.StreakPercent
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": set}); err != nil {
		return AutoRewardsConfig{}, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	updated, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return in, nil
	}
	return autoRewardsFromRestaurant(updated), nil
}

type CouponStats struct {
	Issued         int     `json:"issued"`
	Active         int     `json:"active"`
	Redeemed       int     `json:"redeemed"`
	Expired        int     `json:"expired"`
	Revoked        int     `json:"revoked"`
	TotalUses      int     `json:"totalUses"`
	RedemptionRate float64 `json:"redemptionRate"`
	TotalDiscount  int64   `json:"totalDiscount"`
	TotalRevenue   int64   `json:"totalRevenue"`
}

type CouponOverviewResponse struct {
	Offers      []model.Coupon      `json:"offers"`
	Codes       []model.CouponCode  `json:"codes"`
	AutoRewards AutoRewardsConfig   `json:"autoRewards"`
	QuietHours  []model.QuietWindow `json:"quietHours"`
	QuietPhrase string              `json:"quietPhrase"`
	Plan        string              `json:"plan"`
	ProAllowed  bool                `json:"proAllowed"`
	Currency    string              `json:"currency"`
	Stats       CouponStats         `json:"stats"`
}

func (s *Service) CouponOverview(ctx context.Context, actor Actor) (CouponOverviewResponse, error) {
	return s.CouponOverviewFiltered(ctx, actor, time.Time{}, time.Time{}, primitive.NilObjectID)
}

func (s *Service) CouponOverviewFiltered(ctx context.Context, actor Actor, from, to time.Time, branchID primitive.ObjectID) (CouponOverviewResponse, error) {
	if err := actor.Need(rbac.CouponsView); err != nil {
		return CouponOverviewResponse{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return CouponOverviewResponse{}, err
	}
	offers, err := listAll[model.Coupon](ctx, s.c("coupons"), bson.M{"restaurantId": actor.RestaurantID})
	if err != nil {
		return CouponOverviewResponse{}, err
	}
	codeFilter := bson.M{"restaurantId": actor.RestaurantID}
	if !from.IsZero() || !to.IsZero() {
		rng := bson.M{}
		if !from.IsZero() {
			rng["$gte"] = from
		}
		if !to.IsZero() {
			rng["$lt"] = to
		}
		codeFilter["createdAt"] = rng
	}
	codes, err := listAll[model.CouponCode](ctx, s.c("coupon_codes"), codeFilter)
	if err != nil {
		return CouponOverviewResponse{}, err
	}
	if effectiveBranch := actor.Branch(branchID); !effectiveBranch.IsZero() {
		// Scope redeemed/used coupon codes to orders placed at this branch, while retaining active promo codes.
		ordCur, oerr := s.c("orders").Find(ctx, bson.M{
			"restaurantId": actor.RestaurantID,
			"branchId":     effectiveBranch,
			"couponCode":   bson.M{"$ne": ""},
		}, options.Find().SetProjection(bson.M{"_id": 1, "couponCode": 1, "discount": 1, "total": 1}))
		if oerr == nil {
			defer ordCur.Close(ctx)
			branchOrders := map[primitive.ObjectID]bool{}
			type codeBranchAgg struct {
				uses     int
				discount int64
				revenue  int64
			}
			byCode := map[string]*codeBranchAgg{}
			for ordCur.Next(ctx) {
				var row struct {
					ID         primitive.ObjectID `bson:"_id"`
					CouponCode string             `bson:"couponCode"`
					Discount   int64              `bson:"discount"`
					Total      int64              `bson:"total"`
				}
				if ordCur.Decode(&row) == nil {
					branchOrders[row.ID] = true
					k := strings.ToUpper(strings.TrimSpace(row.CouponCode))
					if k != "" {
						agg := byCode[k]
						if agg == nil {
							agg = &codeBranchAgg{}
							byCode[k] = agg
						}
						agg.uses++
						agg.discount += row.Discount
						agg.revenue += row.Total
					}
				}
			}
			filtered := make([]model.CouponCode, 0, len(codes))
			for _, c := range codes {
				k := strings.ToUpper(strings.TrimSpace(c.Code))
				if agg, ok := byCode[k]; ok {
					c.UsedCount = agg.uses
					c.TotalDiscount = agg.discount
					c.TotalRevenue = agg.revenue
					filtered = append(filtered, c)
					continue
				}
				if !c.RedeemedOrderID.IsZero() && !branchOrders[c.RedeemedOrderID] {
					continue
				}
				if c.Status == model.CouponIssued && !c.OneTime {
					c.UsedCount = 0
					c.TotalDiscount = 0
					c.TotalRevenue = 0
					filtered = append(filtered, c)
				}
			}
			codes = filtered
		}
	}

	// Enrich guest names for older coupon codes that didn't denormalize GuestName.
	missingGuestIDs := make([]primitive.ObjectID, 0)
	seenMissing := map[primitive.ObjectID]bool{}
	for _, c := range codes {
		if c.GuestName == "" && !c.GuestProfileID.IsZero() && !seenMissing[c.GuestProfileID] {
			seenMissing[c.GuestProfileID] = true
			missingGuestIDs = append(missingGuestIDs, c.GuestProfileID)
		}
	}
	guestNames := map[primitive.ObjectID]string{}
	if len(missingGuestIDs) > 0 {
		profiles, _ := listAll[model.GuestProfile](ctx, s.c("guest_profiles"), bson.M{
			"_id":          bson.M{"$in": missingGuestIDs},
			"restaurantId": actor.RestaurantID,
		})
		for _, p := range profiles {
			guestNames[p.ID] = p.Name
		}
	}

	now := s.now()
	stats := CouponStats{Issued: len(codes)}
	promoUsesByOffer := map[primitive.ObjectID]int{}
	for i := range codes {
		c := &codes[i]
		if c.GuestName == "" && !c.GuestProfileID.IsZero() {
			c.GuestName = guestNames[c.GuestProfileID]
		}
		if c.TotalDiscount == 0 && c.Discount > 0 {
			c.TotalDiscount = c.Discount
		}
		if c.TotalRevenue == 0 && c.OrderTotal > 0 {
			c.TotalRevenue = c.OrderTotal
		}
		if c.OneTime && c.Status == model.CouponRedeemed && c.UsedCount == 0 {
			c.UsedCount = 1
		}
		if !c.OneTime && !c.CouponID.IsZero() {
			promoUsesByOffer[c.CouponID] = c.UsedCount
		}
		stats.TotalDiscount += c.TotalDiscount
		stats.TotalRevenue += c.TotalRevenue
		stats.TotalUses += c.UsedCount

		expired := !c.ExpiresAt.IsZero() && !now.Before(c.ExpiresAt)
		switch {
		case c.Status == model.CouponRevoked:
			stats.Revoked++
		case c.Status == model.CouponRedeemed || (!c.OneTime && c.MaxUses > 0 && c.UsedCount >= c.MaxUses):
			stats.Redeemed++
		case expired:
			stats.Expired++
		default:
			stats.Active++
		}
	}
	if stats.Issued > 0 {
		redeemedAny := 0
		for _, c := range codes {
			if c.UsedCount > 0 || c.Status == model.CouponRedeemed {
				redeemedAny++
			}
		}
		stats.RedemptionRate = float64(redeemedAny) * 100 / float64(stats.Issued)
	}

	for i := range offers {
		if uses, ok := promoUsesByOffer[offers[i].ID]; ok {
			offers[i].UsedCount = uses
		}
	}
	sort.Slice(offers, func(i, j int) bool { return offers[i].CreatedAt.After(offers[j].CreatedAt) })
	sort.Slice(codes, func(i, j int) bool { return codes[i].CreatedAt.After(codes[j].CreatedAt) })

	return CouponOverviewResponse{
		Offers:      offers,
		Codes:       codes,
		AutoRewards: autoRewardsFromRestaurant(rest),
		QuietHours:  rest.QuietHours,
		QuietPhrase: QuietPhrase(rest.QuietHours),
		Plan:        rest.Plan,
		ProAllowed:  model.PlanAtLeast(rest.Plan, model.PlanPro),
		Currency:    rest.Currency,
		Stats:       stats,
	}, nil
}

type FeedbackRecoveryInput struct {
	Kind        string `json:"kind"`        // "percent" or "fixed"
	Value       int64  `json:"value"`       // percent (e.g. 15) or pesewas
	MinSpend    int64  `json:"minSpend"`    // pesewas
	MaxDiscount int64  `json:"maxDiscount"` // pesewas cap for percent
	ExpiresDays int    `json:"expiresDays"` // default 30
	Channel     string `json:"channel"`     // "sms", "whatsapp", "email", or ""
	Phone       string `json:"phone"`
	Email       string `json:"email"`
	Note        string `json:"note"`
}

func (s *Service) RecoverFeedback(ctx context.Context, actor Actor, feedbackID primitive.ObjectID, in FeedbackRecoveryInput) (IssueCodeResult, error) {
	if err := actor.Need(rbac.FeedbackUpdate); err != nil {
		return IssueCodeResult{}, err
	}
	if err := actor.Need(rbac.CouponsIssue); err != nil {
		return IssueCodeResult{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return IssueCodeResult{}, err
	}
	var fb model.Feedback
	err = s.c("feedback").FindOne(ctx, bson.M{"_id": feedbackID, "restaurantId": actor.RestaurantID}).Decode(&fb)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return IssueCodeResult{}, E(404, "We couldn't find that feedback note.")
	}
	if err != nil {
		return IssueCodeResult{}, err
	}
	if fb.RecoveryCouponCode != "" {
		return IssueCodeResult{}, E(409, "An apology coupon ("+fb.RecoveryCouponCode+") was already issued for this note.")
	}

	kind := strings.TrimSpace(in.Kind)
	if kind == "" {
		kind = "percent"
	}
	if kind != "percent" && kind != "fixed" {
		return IssueCodeResult{}, E(400, "Choose a percentage or a fixed amount.")
	}
	val := in.Value
	if val <= 0 {
		val = 15
	}
	if kind == "percent" && val > 100 {
		return IssueCodeResult{}, E(400, "Percentage discounts must be between 1% and 100%.")
	}
	if in.MinSpend < 0 || in.MaxDiscount < 0 {
		return IssueCodeResult{}, E(400, "Spend and discount caps cannot be negative.")
	}
	maxDisc := in.MaxDiscount
	if kind != "percent" {
		maxDisc = 0
	}
	days := in.ExpiresDays
	if days <= 0 {
		days = 30
	}

	var profile model.GuestProfile
	hasGuest := false
	guestID := fb.GuestProfileID
	if guestID.IsZero() && !fb.OrderID.IsZero() {
		var ord model.Order
		if err := s.c("orders").FindOne(ctx, bson.M{"_id": fb.OrderID, "restaurantId": actor.RestaurantID}).Decode(&ord); err == nil {
			guestID = ord.GuestProfileID
		}
	}
	if !guestID.IsZero() {
		if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": guestID, "restaurantId": actor.RestaurantID}).Decode(&profile); err == nil {
			hasGuest = true
		}
	}
	if !hasGuest && fb.GuestName != "" {
		profile.Name = fb.GuestName
	}

	offer := formatCouponOffer(kind, val, rest.Currency)
	code, err := s.insertCode(ctx, rest, profile, hasGuest, kind, val, in.MinSpend, maxDisc, false, "recovery", offer, days, s.now())
	if err != nil {
		return IssueCodeResult{}, err
	}
	if !hasGuest && fb.GuestName != "" {
		code.GuestName = fb.GuestName
		_, _ = s.c("coupon_codes").UpdateByID(ctx, code.ID, bson.M{"$set": bson.M{"guestName": fb.GuestName}})
	}

	_, _ = s.c("feedback").UpdateByID(ctx, fb.ID, bson.M{
		"$set": bson.M{"status": "seen", "recoveryCouponCode": code.Code},
	})

	shareURL := s.Cfg.AppBaseURL + "/c/" + code.Code
	out := IssueCodeResult{Code: code, ShareURL: shareURL}
	ch := strings.ToLower(strings.TrimSpace(in.Channel))
	if ch == "" {
		if strings.TrimSpace(in.Phone) != "" || (hasGuest && profile.Phone != "") {
			ch = s.preferredPhoneChannel()
		} else if strings.TrimSpace(in.Email) != "" || (hasGuest && profile.Email != "") {
			ch = "email"
		}
	}
	if ch != "" && ch != "none" {
		delivered, to, warn := s.deliverCouponMessage(ctx, rest, profile, hasGuest, code, shareURL, ch, in.Phone, in.Email, in.Note, "recovery")
		out.Delivered = delivered
		out.Channel = ch
		out.To = to
		out.Warning = warn
	}
	return out, nil
}

func (s *Service) SpotQuietHours(ctx context.Context, actor Actor) (model.QuietWindow, error) {
	if err := actor.Need(rbac.CouponsUpdate); err != nil {
		return model.QuietWindow{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.QuietWindow{}, err
	}
	if err := s.requirePlan(rest, model.PlanPro); err != nil {
		return model.QuietWindow{}, err
	}
	cur, err := s.c("orders").Find(ctx, bson.M{
		"restaurantId":  actor.RestaurantID,
		"paymentStatus": model.PayPaid,
		"createdAt":     bson.M{"$gte": s.now().Add(-28 * 24 * time.Hour)},
	})
	if err != nil {
		return model.QuietWindow{}, err
	}
	defer cur.Close(ctx)
	var times []time.Time
	for cur.Next(ctx) {
		var o struct {
			CreatedAt time.Time `bson:"createdAt"`
		}
		if err := cur.Decode(&o); err != nil {
			return model.QuietWindow{}, err
		}
		times = append(times, o.CreatedAt)
	}
	win := DetectQuietHours(times, rest.Timezone)
	_, err = s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": bson.M{"quietHours": []model.QuietWindow{win}}})
	if err == nil {
		s.invalidateRestaurant(ctx, rest.ID)
	}
	return win, err
}

func (s *Service) SetQuietHours(ctx context.Context, actor Actor, windows []model.QuietWindow) error {
	if err := actor.Need(rbac.CouponsUpdate); err != nil {
		return err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return err
	}
	if err := s.requirePlan(rest, model.PlanPro); err != nil {
		return err
	}
	if windows == nil {
		windows = []model.QuietWindow{}
	}
	for _, w := range windows {
		if w.Weekday < 0 || w.Weekday > 6 {
			return E(400, "Quiet hour weekday must be between 0 (Sunday) and 6 (Saturday).")
		}
		if w.StartMin < 0 || w.EndMin > 24*60 || w.StartMin >= w.EndMin {
			return E(400, "Quiet hour end time must be after start time.")
		}
	}
	_, err = s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": bson.M{"quietHours": windows}})
	if err == nil {
		s.invalidateRestaurant(ctx, rest.ID)
	}
	return err
}

func (s *Service) PublicCoupon(ctx context.Context, code string) (model.CouponCode, model.Restaurant, error) {
	var doc model.CouponCode
	err := s.c("coupon_codes").FindOne(ctx, bson.M{"code": strings.ToUpper(strings.TrimSpace(code))}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return doc, model.Restaurant{}, E(404, "That coupon code doesn't match.")
	}
	if err != nil {
		return doc, model.Restaurant{}, err
	}
	rest, err := s.restaurant(ctx, doc.RestaurantID)
	return doc, rest, err
}
