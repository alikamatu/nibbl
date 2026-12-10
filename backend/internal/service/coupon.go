package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

func (s *Service) quoteCoupon(ctx context.Context, rest model.Restaurant, subtotal int64, raw string) (*model.CouponCode, int64, error) {
	code := strings.ToUpper(strings.TrimSpace(raw))
	var doc model.CouponCode
	err := s.c("coupon_codes").FindOne(ctx, bson.M{"restaurantId": rest.ID, "code": code}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, 0, E(404, "That coupon code doesn't match. Check it and try again.")
	}
	if err != nil {
		return nil, 0, err
	}
	if doc.Status == model.CouponRedeemed || doc.Status == model.CouponReserved {
		return nil, 0, E(409, "This coupon has already been used.")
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
	return &doc, money.Discount(subtotal, doc.Kind, doc.Value), nil
}

func (s *Service) issueNextCoupon(ctx context.Context, rest model.Restaurant, order model.Order, profile model.GuestProfile, hasGuest bool, now time.Time) (model.CouponCode, error) {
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
	return s.insertCode(ctx, rest, profile, hasGuest, "percent", int64(percent), rest.WelcomeMinSpend, quiet, source, offer, now)
}

func (s *Service) insertCode(ctx context.Context, rest model.Restaurant, profile model.GuestProfile, hasGuest bool, kind string, value, minSpend int64, quiet bool, source, offer string, now time.Time) (model.CouponCode, error) {
	days := rest.WelcomeDays
	if days <= 0 {
		days = 30
	}
	terms := []string{}
	if quiet {
		if phrase := QuietPhrase(rest.QuietHours); phrase != "" {
			terms = append(terms, phrase)
		}
	}
	if minSpend > 0 {
		terms = append(terms, "Min. spend "+money.Format(minSpend, rest.Currency))
	}
	terms = append(terms, "One use")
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
			QuietOnly:    quiet,
			OneTime:      true,
			Offer:        offer,
			Terms:        strings.Join(terms, " · "),
			Status:       model.CouponIssued,
			ExpiresAt:    now.Add(time.Duration(days) * 24 * time.Hour),
			CreatedAt:    now,
			Source:       source,
		}
		if hasGuest {
			doc.GuestProfileID = profile.ID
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
	Name      string     `json:"name"`
	Kind      string     `json:"kind"`
	Value     int64      `json:"value"`
	MinSpend  int64      `json:"minSpend"`
	ExpiresAt *time.Time `json:"expiresAt"`
	OneTime   bool       `json:"oneTime"`
	QuietOnly bool       `json:"quietOnly"`
	Active    bool       `json:"active"`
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
	if in.Name == "" {
		return model.Coupon{}, E(400, "Give the coupon a name.")
	}
	if in.Kind != "percent" && in.Kind != "fixed" {
		return model.Coupon{}, E(400, "Choose a percentage or a fixed amount.")
	}
	if in.Value <= 0 {
		return model.Coupon{}, E(400, "Set the discount above zero.")
	}
	doc := model.Coupon{
		ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, Name: in.Name, Kind: in.Kind,
		Value: in.Value, MinSpend: in.MinSpend, ExpiresAt: in.ExpiresAt, OneTime: in.OneTime,
		QuietOnly: in.QuietOnly, Active: true, Source: "manual", CreatedAt: s.now(),
	}
	if !in.Active && in.Name != "" {
		doc.Active = in.Active
	}
	_, err = s.c("coupons").InsertOne(ctx, doc)
	return doc, err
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
	var doc model.Coupon
	err := s.c("coupons").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return doc, E(404, "We couldn't find that coupon.")
	}
	if err != nil {
		return doc, err
	}
	doc.Name = in.Name
	doc.Kind = in.Kind
	doc.Value = in.Value
	doc.MinSpend = in.MinSpend
	doc.ExpiresAt = in.ExpiresAt
	doc.OneTime = in.OneTime
	doc.QuietOnly = in.QuietOnly
	doc.Active = in.Active
	_, err = s.c("coupons").ReplaceOne(ctx, bson.M{"_id": id}, doc)
	return doc, err
}

func (s *Service) IssueManualCode(ctx context.Context, actor Actor, couponID primitive.ObjectID, guestID primitive.ObjectID) (model.CouponCode, error) {
	if err := actor.Need(rbac.CouponsIssue); err != nil {
		return model.CouponCode{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.CouponCode{}, err
	}
	var def model.Coupon
	err = s.c("coupons").FindOne(ctx, bson.M{"_id": couponID, "restaurantId": actor.RestaurantID}).Decode(&def)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return model.CouponCode{}, E(404, "We couldn't find that coupon.")
	}
	if err != nil {
		return model.CouponCode{}, err
	}
	if def.QuietOnly {
		if err := s.requirePlan(rest, model.PlanPro); err != nil {
			return model.CouponCode{}, err
		}
	}
	var profile model.GuestProfile
	has := false
	if !guestID.IsZero() {
		if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": guestID, "restaurantId": actor.RestaurantID}).Decode(&profile); err != nil {
			return model.CouponCode{}, E(404, "We couldn't find that customer.")
		}
		has = true
	}
	offer := def.Name
	if def.Kind == "percent" {
		offer = fmt.Sprintf("%d%% off", def.Value)
	} else {
		offer = money.Format(def.Value, rest.Currency) + " off"
	}
	code, err := s.insertCode(ctx, rest, profile, has, def.Kind, def.Value, def.MinSpend, def.QuietOnly, "manual", offer, s.now())
	if err != nil {
		return code, err
	}
	code.CouponID = def.ID
	_, _ = s.c("coupon_codes").UpdateByID(ctx, code.ID, bson.M{"$set": bson.M{"couponId": def.ID}})
	if def.ExpiresAt != nil {
		code.ExpiresAt = *def.ExpiresAt
		_, _ = s.c("coupon_codes").UpdateByID(ctx, code.ID, bson.M{"$set": bson.M{"expiresAt": code.ExpiresAt}})
	}
	return code, nil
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
