package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/geo"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"github.com/nibbl-menu/nibbl/internal/realtime"
	"github.com/nibbl-menu/nibbl/internal/storage"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// OpError is a failure with an HTTP status and a sentence a person can read.
type OpError struct {
	Code int
	Msg  string
	// Reason is a stable code for the client, e.g. "forbidden".
	Reason string
	// Perm is the missing permission on a 403.
	Perm string
}

func (e *OpError) Error() string { return e.Msg }

func E(code int, msg string) error { return &OpError{Code: code, Msg: msg} }

func planLimitErr(msg string) error {
	return &OpError{Code: 403, Msg: msg, Reason: "plan_limit"}
}

func subscriptionErr(msg string) error {
	return &OpError{Code: 402, Msg: msg, Reason: "subscription_required"}
}

// Actor is the staff member calling a restaurant route.
type Actor struct {
	RestaurantID primitive.ObjectID
	BranchID     primitive.ObjectID
	StaffID      primitive.ObjectID
	Role         string   // a built-in role key, or "custom"
	Perms        rbac.Set // what they can do; see Can and Need in rbac.go
}

// Service is the Nibbl domain layer. Payments, coupon redemption, guest totals
// and receipt creation share one MongoDB transaction.
type Service struct {
	DB     *mongo.Database
	Cache  cache.Store
	Store  storage.Store
	Hub    *realtime.Hub
	Pay    *pay.Client
	Sender messaging.Provider
	Mailer messaging.Mailer
	// Geo searches addresses for delivery; nil turns address search off.
	Geo geo.Searcher
	Cfg config.Config
	Now func() time.Time
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

func (s *Service) c(name string) *mongo.Collection { return s.DB.Collection(name) }

func (s *Service) tx(ctx context.Context, fn func(mongo.SessionContext) error) error {
	sess, err := s.DB.Client().StartSession()
	if err != nil {
		return err
	}
	defer sess.EndSession(ctx)
	_, err = sess.WithTransaction(ctx, func(sc mongo.SessionContext) (interface{}, error) {
		return nil, fn(sc)
	})
	return err
}

func (s *Service) emit(rest, table primitive.ObjectID, typ string, data any) {
	if s.Hub == nil || s.Cfg.EnableChangeStreams {
		return
	}
	s.Hub.Publish(rest.Hex(), table.Hex(), realtime.Event{Type: typ, Data: data})
}

func (s *Service) requireActiveSubscription(rest model.Restaurant) error {
	now := s.now()
	if rest.IsTrialExpired(now) {
		return subscriptionErr("Your 30-day free trial has ended. Choose a plan in Settings → Billing to continue.")
	}
	if rest.IsPeriodExpired(now) {
		return subscriptionErr("Your subscription renewal is due. Renew in Settings → Billing to continue.")
	}
	if rest.BillingStatus == model.BillingCancelled && (rest.CurrentPeriodEnd == nil || now.After(*rest.CurrentPeriodEnd)) {
		return subscriptionErr("Your subscription is cancelled. Reactivate a plan in Settings → Billing to continue.")
	}
	return nil
}

func (s *Service) requirePlan(rest model.Restaurant, need string) error {
	if err := s.requireActiveSubscription(rest); err != nil {
		return err
	}
	if model.PlanAtLeast(rest.Plan, need) {
		return nil
	}
	switch need {
	case model.PlanGrowth:
		return planLimitErr("Campaigns and customer tags are included on Growth and Pro. Upgrade in Settings → Billing.")
	case model.PlanPro:
		return planLimitErr("This feature is included on Pro. Upgrade in Settings → Billing.")
	default:
		return planLimitErr("Your current plan doesn't include that. Upgrade in Settings → Billing.")
	}
}

func (s *Service) checkTableAllowance(ctx context.Context, rest model.Restaurant, adding int) error {
	if err := s.requireActiveSubscription(rest); err != nil {
		return err
	}
	spec := model.PlanSpecFor(rest.Plan)
	n, err := s.c("tables").CountDocuments(ctx, bson.M{"restaurantId": rest.ID})
	if err != nil {
		return err
	}
	if int(n)+adding <= spec.MaxTables {
		return nil
	}
	switch rest.Plan {
	case model.PlanStarter:
		return planLimitErr(fmt.Sprintf("Starter includes up to %d tables (you have %d). Upgrade to Growth (70 tables) or Pro (200 tables) in Settings → Billing.", spec.MaxTables, n))
	case model.PlanGrowth:
		return planLimitErr(fmt.Sprintf("Growth includes up to %d tables (you have %d). Upgrade to Pro (200 tables) in Settings → Billing.", spec.MaxTables, n))
	default:
		return planLimitErr(fmt.Sprintf("Pro includes up to %d tables (you have %d).", spec.MaxTables, n))
	}
}

func (s *Service) checkStaffAllowance(ctx context.Context, rest model.Restaurant, adding int) error {
	if err := s.requireActiveSubscription(rest); err != nil {
		return err
	}
	spec := model.PlanSpecFor(rest.Plan)
	n, err := s.c("staff").CountDocuments(ctx, bson.M{"restaurantId": rest.ID, "active": true})
	if err != nil {
		return err
	}
	if int(n)+adding <= spec.MaxStaff {
		return nil
	}
	switch rest.Plan {
	case model.PlanStarter:
		return planLimitErr(fmt.Sprintf("Starter includes up to %d active staff logins. Upgrade to Growth (15 staff) or Pro (50 staff) in Settings → Billing.", spec.MaxStaff))
	case model.PlanGrowth:
		return planLimitErr(fmt.Sprintf("Growth includes up to %d active staff logins. Upgrade to Pro (50 staff) in Settings → Billing.", spec.MaxStaff))
	default:
		return planLimitErr(fmt.Sprintf("Pro includes up to %d active staff logins.", spec.MaxStaff))
	}
}

func (s *Service) checkBranchAllowance(ctx context.Context, rest model.Restaurant, adding int) error {
	if err := s.requireActiveSubscription(rest); err != nil {
		return err
	}
	allowed := rest.AllowedBranches()
	n, err := s.c("branches").CountDocuments(ctx, bson.M{"restaurantId": rest.ID})
	if err != nil {
		return err
	}
	if int(n)+adding <= allowed {
		return nil
	}
	switch rest.Plan {
	case model.PlanStarter:
		return planLimitErr("Starter includes 1 branch. Upgrade to Growth (3 branches) or Pro (15 branches) in Settings → Billing.")
	case model.PlanGrowth:
		return planLimitErr(fmt.Sprintf("Your Growth plan currently covers %d branches. Add an extra branch (+GH₵ 99/month) or upgrade to Pro (15 branches) in Settings → Billing.", allowed))
	default:
		return planLimitErr(fmt.Sprintf("Your Pro plan currently covers %d branches. Add an extra branch (+GH₵ 99/month) in Settings → Billing.", allowed))
	}
}

// Restaurant loads one tenant. Callers must already be scoped to it.
func (s *Service) Restaurant(ctx context.Context, id primitive.ObjectID) (model.Restaurant, error) {
	return s.restaurant(ctx, id)
}

func (s *Service) restaurant(ctx context.Context, id primitive.ObjectID) (model.Restaurant, error) {
	if cached, ok := s.cachedRestaurantGet(ctx, id); ok {
		return cached, nil
	}
	var r model.Restaurant
	err := s.c("restaurants").FindOne(ctx, bson.M{"_id": id}).Decode(&r)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return r, E(404, "We couldn't find that restaurant.")
	}
	if err != nil {
		return r, err
	}
	r.Normalize()
	s.cachedRestaurantSet(ctx, r)
	return r, nil
}

func (s *Service) branchByID(ctx context.Context, id primitive.ObjectID) (model.Branch, error) {
	if cached, ok := cache.GetJSON[model.Branch](ctx, s.Cache, keyBranch(id)); ok {
		return cached, nil
	}
	var b model.Branch
	err := s.c("branches").FindOne(ctx, bson.M{"_id": id}).Decode(&b)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return b, E(404, "We couldn't find that table.")
	}
	if err != nil {
		return b, err
	}
	cache.SetJSON(ctx, s.Cache, keyBranch(id), b, branchCacheTTL)
	return b, nil
}

type TableContext struct {
	Table      model.Table
	Restaurant model.Restaurant
	Branch     model.Branch
}

func (s *Service) TableByToken(ctx context.Context, token string) (TableContext, error) {
	var out TableContext
	err := s.c("tables").FindOne(ctx, bson.M{"token": token}).Decode(&out.Table)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return out, E(404, "We couldn't find that table. Scan the code on your table again.")
	}
	if err != nil {
		return out, err
	}
	out.Restaurant, err = s.restaurant(ctx, out.Table.RestaurantID)
	if err != nil {
		return out, err
	}
	out.Branch, err = s.branchByID(ctx, out.Table.BranchID)
	return out, err
}

func (s *Service) ownOrder(ctx context.Context, actor Actor, id primitive.ObjectID) (model.Order, error) {
	var o model.Order
	err := s.c("orders").FindOne(ctx, actor.scoped(bson.M{"_id": id})).Decode(&o)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return o, E(404, "We couldn't find that order.")
	}
	o.Normalize()
	return o, err
}

func (s *Service) nextNumber(ctx context.Context, restID primitive.ObjectID, prefix string) (string, error) {
	n, err := s.nextSeq(ctx, restID, prefix)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s-%06d", prefix, n), nil
}

// nextSeq counts up one of a restaurant's sequences (order numbers, receipts).
func (s *Service) nextSeq(ctx context.Context, restID primitive.ObjectID, key string) (int, error) {
	var res struct {
		N int `bson:"n"`
	}
	err := s.c("counters").FindOneAndUpdate(ctx,
		bson.M{"_id": restID.Hex() + ":" + key},
		bson.M{"$inc": bson.M{"n": 1}},
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After),
	).Decode(&res)
	return res.N, err
}

func NormPhone(p string) string {
	p = strings.TrimSpace(p)
	p = strings.ReplaceAll(p, " ", "")
	p = strings.ReplaceAll(p, "-", "")
	return p
}

func NormEmail(e string) string { return strings.ToLower(strings.TrimSpace(e)) }

func randomCode(n int) string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, n)
	_, _ = rand.Read(b)
	out := make([]byte, n)
	for i := range b {
		out[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(out)
}

func hashCode(secret, code string) string {
	sum := sha256.Sum256([]byte(secret + ":" + code))
	return hex.EncodeToString(sum[:])
}

func locOf(tz string) *time.Location {
	if tz == "" {
		return time.UTC
	}
	l, err := time.LoadLocation(tz)
	if err != nil {
		return time.UTC
	}
	return l
}

func InQuiet(windows []model.QuietWindow, tz string, now time.Time) bool {
	if len(windows) == 0 {
		return false
	}
	lt := now.In(locOf(tz))
	mins := lt.Hour()*60 + lt.Minute()
	wd := int(lt.Weekday())
	for _, w := range windows {
		if w.Weekday >= 0 && w.Weekday != wd {
			continue
		}
		if mins >= w.StartMin && mins < w.EndMin {
			return true
		}
	}
	return false
}

func hour12(h int) int {
	h = h % 12
	if h == 0 {
		return 12
	}
	return h
}

func suffix(h int) string {
	if h >= 12 {
		return "pm"
	}
	return "am"
}

// QuietPhrase renders windows such as "Tue–Thu, 2–5 pm".
func QuietPhrase(ws []model.QuietWindow) string {
	if len(ws) == 0 {
		return ""
	}
	days := []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
	start, end := ws[0].StartMin, ws[0].EndMin
	same := true
	consecutive := len(ws) > 1
	for i, w := range ws {
		if w.StartMin != start || w.EndMin != end || w.Weekday < 0 || w.Weekday > 6 {
			same = false
		}
		if i > 0 && w.Weekday != ws[i-1].Weekday+1 {
			consecutive = false
		}
	}
	var day string
	if same && consecutive {
		day = days[ws[0].Weekday] + "–" + days[ws[len(ws)-1].Weekday]
	} else if same && len(ws) == 1 && ws[0].Weekday >= 0 {
		day = days[ws[0].Weekday]
	} else {
		parts := make([]string, 0, len(ws))
		for _, w := range ws {
			if w.Weekday >= 0 && w.Weekday <= 6 {
				parts = append(parts, days[w.Weekday])
			}
		}
		day = strings.Join(parts, ", ")
	}
	span := clock(start) + "–" + clock(end)
	if start%60 == 0 && end%60 == 0 && suffix(start/60) == suffix(end/60) {
		span = fmt.Sprintf("%d–%d %s", hour12(start/60), hour12(end/60), suffix(end/60))
	}
	if day == "" {
		return span
	}
	return day + ", " + span
}

func clock(m int) string {
	h := m / 60
	min := m % 60
	if min == 0 {
		return fmt.Sprintf("%d %s", hour12(h), suffix(h))
	}
	return fmt.Sprintf("%d:%02d %s", hour12(h), min, suffix(h))
}

// DetectQuietHours finds the quietest 3-hour block between 11:00 and 21:00.
func DetectQuietHours(times []time.Time, tz string) model.QuietWindow {
	loc := locOf(tz)
	var counts [7][24]int
	for _, t := range times {
		lt := t.In(loc)
		counts[int(lt.Weekday())][lt.Hour()]++
	}
	best := int(^uint(0) >> 1)
	win := model.QuietWindow{Weekday: 2, StartMin: 14 * 60, EndMin: 17 * 60}
	for wd := 0; wd < 7; wd++ {
		for start := 11; start <= 18; start++ {
			sum := counts[wd][start] + counts[wd][start+1] + counts[wd][start+2]
			if sum < best {
				best = sum
				win = model.QuietWindow{Weekday: wd, StartMin: start * 60, EndMin: (start + 3) * 60}
			}
		}
	}
	win.Label = QuietPhrase([]model.QuietWindow{win})
	return win
}
