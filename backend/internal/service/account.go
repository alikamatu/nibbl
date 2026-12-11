package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"golang.org/x/text/unicode/norm"
)

const (
	// MinPasswordLen matches the rule for staff created from Settings.
	MinPasswordLen = 8
	// MaxPasswordLen keeps bcrypt inside its 72-byte input limit.
	MaxPasswordLen = 72
	resetTTL       = time.Hour
	resetCooldown  = time.Minute
)

// SignupInput creates a restaurant, its first branch and its owner.
type SignupInput struct {
	RestaurantName string `json:"restaurantName"`
	Name           string `json:"name"`
	Email          string `json:"email"`
	Password       string `json:"password"`
	Currency       string `json:"currency"`
	Plan           string `json:"plan"`
	Interval       string `json:"interval"`
	AcceptTerms    bool   `json:"acceptTerms"`
	Newsletter     bool   `json:"newsletter"`
}

// PasswordReset is one emailed reset link. Only the SHA-256 of the token is stored.
type PasswordReset struct {
	ID        primitive.ObjectID `bson:"_id"`
	StaffID   primitive.ObjectID `bson:"staffId"`
	TokenHash string             `bson:"tokenHash"`
	ExpiresAt time.Time          `bson:"expiresAt"`
	UsedAt    *time.Time         `bson:"usedAt,omitempty"`
	CreatedAt time.Time          `bson:"createdAt"`
}

// ResetRequest is what the API returns after a reset is asked for. DevLink is
// only set when DEV_RETURN_OTP is on, so local sign-in works without email.
type ResetRequest struct {
	DevLink string `json:"devLink,omitempty"`
}

// TermsVersion is the date of the Terms of Service and Privacy Policy a new
// account accepts. Change it when either document changes.
const TermsVersion = "2026-12-09"

// sessionTTL is how long a sign-in lasts on one device.
const sessionTTL = 7 * 24 * time.Hour

var currencyRe = regexp.MustCompile(`^[A-Z]{3}$`)

func validPassword(pw string) error {
	if len(pw) < MinPasswordLen {
		return E(400, fmt.Sprintf("Use a password of at least %d characters.", MinPasswordLen))
	}
	if len(pw) > MaxPasswordLen {
		return E(400, fmt.Sprintf("Use a password of at most %d characters.", MaxPasswordLen))
	}
	if commonPassword(pw) {
		return E(400, "That password is too common. Try a longer phrase only you would use.")
	}
	return nil
}

// strongPassword adds the checks that need to know who the password is for.
func strongPassword(pw, email string, words ...string) error {
	if err := validPassword(pw); err != nil {
		return err
	}
	lower := strings.ToLower(pw)
	if local, _, ok := strings.Cut(email, "@"); ok && len(local) >= 4 && strings.Contains(lower, strings.ToLower(local)) {
		return E(400, "Don't use your email address in your password.")
	}
	for _, w := range words {
		w = strings.ToLower(strings.TrimSpace(w))
		if len(w) >= 4 && lower == w {
			return E(400, "Don't use your name or your restaurant's name as your password.")
		}
	}
	return nil
}

func validEmail(email string) bool {
	if email == "" || len(email) > 254 {
		return false
	}
	addr, err := mail.ParseAddress(email)
	return err == nil && addr.Address == email && strings.Contains(email[strings.LastIndex(email, "@"):], ".")
}

// Slugify turns a restaurant name into a URL-safe slug: "Olive & Oak" → "olive-oak".
func Slugify(name string) string {
	var b strings.Builder
	dash := false
	for _, r := range norm.NFKD.String(strings.ToLower(name)) {
		switch {
		case unicode.Is(unicode.Mn, r):
			// drop accents left over from decomposition
		case r < unicode.MaxASCII && (unicode.IsLetter(r) || unicode.IsDigit(r)):
			b.WriteRune(r)
			dash = false
		default:
			if b.Len() > 0 && !dash {
				b.WriteByte('-')
				dash = true
			}
		}
	}
	slug := strings.Trim(b.String(), "-")
	if len(slug) > 48 {
		slug = strings.Trim(slug[:48], "-")
	}
	if slug == "" {
		slug = "restaurant"
	}
	return slug
}

func (s *Service) freeSlug(ctx context.Context, base string) (string, error) {
	slug := base
	for i := 0; i < 6; i++ {
		n, err := s.c("restaurants").CountDocuments(ctx, bson.M{"slug": slug})
		if err != nil {
			return "", err
		}
		if n == 0 {
			return slug, nil
		}
		slug = fmt.Sprintf("%s-%s", base, strings.ToLower(randomCode(4)))
	}
	return "", E(409, "Try a slightly different restaurant name.")
}

// Signup creates a Starter restaurant with one branch and signs its owner in.
func (s *Service) Signup(ctx context.Context, in SignupInput) (LoginResult, error) {
	in.RestaurantName = strings.TrimSpace(in.RestaurantName)
	in.Name = strings.TrimSpace(in.Name)
	email := NormEmail(in.Email)
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "GHS"
	}
	plan := strings.ToLower(strings.TrimSpace(in.Plan))
	if plan == "" {
		plan = model.PlanStarter
	}
	interval := strings.ToLower(strings.TrimSpace(in.Interval))
	if interval == "" {
		interval = model.IntervalMonthly
	}
	switch {
	case in.RestaurantName == "" || len(in.RestaurantName) > 80:
		return LoginResult{}, E(400, "Add your restaurant's name.")
	case in.Name == "" || len(in.Name) > 80:
		return LoginResult{}, E(400, "Add your name.")
	case !validEmail(email):
		return LoginResult{}, E(400, "That email doesn't look right.")
	case !currencyRe.MatchString(currency):
		return LoginResult{}, E(400, "Use a three-letter currency code, like GHS.")
	case !model.ValidPlan(plan):
		return LoginResult{}, E(400, "Choose Starter, Growth, or Pro.")
	case !model.ValidInterval(interval):
		return LoginResult{}, E(400, "Choose monthly or yearly billing.")
	case !in.AcceptTerms:
		return LoginResult{}, E(400, "Accept the Terms of Service and Privacy Policy to create an account.")
	}
	if err := strongPassword(in.Password, email, in.Name, in.RestaurantName); err != nil {
		return LoginResult{}, err
	}
	taken, err := s.c("staff").CountDocuments(ctx, bson.M{"email": email})
	if err != nil {
		return LoginResult{}, err
	}
	if taken > 0 {
		return LoginResult{}, E(409, "That email already has an account. Sign in instead.")
	}
	slug, err := s.freeSlug(ctx, Slugify(in.RestaurantName))
	if err != nil {
		return LoginResult{}, err
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		return LoginResult{}, err
	}

	now := s.now()
	spec := model.PlanSpecFor(plan)
	trialEnd := now.Add(model.TrialDays * 24 * time.Hour)
	rest := model.Restaurant{
		ID: primitive.NewObjectID(), Name: in.RestaurantName, Slug: slug, Plan: plan,
		Timezone: "UTC", Currency: currency, TaxLabel: "Tax",
		MessageCredits: spec.MonthlyMessages, MessageUsageMonth: now.Format("2006-01"),
		MessagesUsedMonth: 0, ExtraMessageCredits: 0, OnlineFeeBps: spec.OnlineFeeBps,
		BillingStatus: model.BillingTrialing, BillingInterval: interval, TrialEndsAt: &trialEnd,
		WelcomePercent: 10, WelcomeDays: 30, StreakVisits: 3,
		QuietHours: []model.QuietWindow{}, CreatedAt: now,
		Hours: []model.DayHours{}, Onboarding: model.Onboarding{Steps: map[string]string{}},
	}
	branch := model.Branch{ID: primitive.NewObjectID(), RestaurantID: rest.ID, Name: "Main", CreatedAt: now}
	owner := model.Staff{
		ID: primitive.NewObjectID(), RestaurantID: rest.ID, Name: in.Name, Email: email,
		PasswordHash: hash, Role: model.RoleOwner, Active: true, CreatedAt: now,
		EmailVerified: false, TermsAcceptedAt: &now, TermsVersion: TermsVersion,
		Newsletter: in.Newsletter, PasswordChangedAt: &now,
	}
	if in.Newsletter {
		owner.NewsletterAt = &now
	}
	err = s.tx(ctx, func(sc mongo.SessionContext) error {
		if _, err := s.c("restaurants").InsertOne(sc, rest); err != nil {
			return err
		}
		if _, err := s.c("branches").InsertOne(sc, branch); err != nil {
			return err
		}
		_, err := s.c("staff").InsertOne(sc, owner)
		return err
	})
	if mongo.IsDuplicateKeyError(err) {
		return LoginResult{}, E(409, "That email already has an account. Sign in instead.")
	}
	if err != nil {
		return LoginResult{}, err
	}
	tok, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.SignStaff(owner, sessionTTL)
	if err != nil {
		return LoginResult{}, err
	}
	out := LoginResult{Token: tok, Staff: owner, Restaurant: rest, Branches: []model.Branch{branch}}
	// The account exists even if the email fails; the person can resend it.
	if link, err := s.sendVerification(ctx, owner, false); err != nil {
		log.Printf("verification email: %v", err)
	} else if s.Cfg.DevReturnOTP {
		out.DevLink = link
	}
	if in.Newsletter {
		s.syncNewsletter(ctx, owner)
	}
	return out, nil
}

func resetHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// RequestPasswordReset emails a one-hour reset link. It answers the same way
// whether or not the email has an account, so it can't be used to find staff.
func (s *Service) RequestPasswordReset(ctx context.Context, email string) (ResetRequest, error) {
	email = NormEmail(email)
	if !validEmail(email) {
		return ResetRequest{}, E(400, "That email doesn't look right.")
	}
	var st model.Staff
	err := s.c("staff").FindOne(ctx, bson.M{"email": email, "active": true}).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return ResetRequest{}, nil
	}
	if err != nil {
		return ResetRequest{}, err
	}
	now := s.now()
	recent, err := s.c("password_resets").CountDocuments(ctx, bson.M{"staffId": st.ID, "createdAt": bson.M{"$gt": now.Add(-resetCooldown)}})
	if err != nil {
		return ResetRequest{}, err
	}
	if recent > 0 {
		return ResetRequest{}, nil
	}
	token := auth.RandomHex(32)
	reset := PasswordReset{ID: primitive.NewObjectID(), StaffID: st.ID, TokenHash: resetHash(token), ExpiresAt: now.Add(resetTTL), CreatedAt: now}
	if _, err := s.c("password_resets").InsertOne(ctx, reset); err != nil {
		return ResetRequest{}, err
	}
	link := fmt.Sprintf("%s/reset-password?token=%s", s.Cfg.AppBaseURL, token)
	if err := s.sendEmail(ctx, st, s.brand().PasswordReset(person(st), link, s.origin(ctx)), reset.ID.Hex()); err != nil {
		return ResetRequest{}, err
	}
	out := ResetRequest{}
	if s.Cfg.DevReturnOTP {
		out.DevLink = link
	}
	return out, nil
}

// ResetPassword spends a reset link, sets the new password and signs the person in.
func (s *Service) ResetPassword(ctx context.Context, token, password string) (LoginResult, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return LoginResult{}, E(400, "That reset link isn't complete. Ask for a new one.")
	}
	if err := validPassword(password); err != nil {
		return LoginResult{}, err
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return LoginResult{}, err
	}
	now := s.now()
	var reset PasswordReset
	// Claim the link atomically so it can only be used once.
	err = s.c("password_resets").FindOneAndUpdate(ctx,
		bson.M{"tokenHash": resetHash(token), "usedAt": bson.M{"$exists": false}, "expiresAt": bson.M{"$gt": now}},
		bson.M{"$set": bson.M{"usedAt": now}},
	).Decode(&reset)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return LoginResult{}, E(400, "That reset link has expired or was already used. Ask for a new one.")
	}
	if err != nil {
		return LoginResult{}, err
	}
	var st model.Staff
	// Opening the emailed link also proves the email address. Every other
	// device is signed out and any lockout is lifted.
	err = s.c("staff").FindOneAndUpdate(ctx,
		bson.M{"_id": reset.StaffID, "active": true},
		bson.M{
			"$set":   bson.M{"passwordHash": hash, "passwordChangedAt": now, "emailVerified": true, "failedLogins": 0},
			"$unset": bson.M{"lockedUntil": ""},
			"$inc":   bson.M{"sessionVersion": 1},
		},
	).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return LoginResult{}, E(400, "That account is no longer active.")
	}
	if err != nil {
		return LoginResult{}, err
	}
	// Any other open links for this person stop working.
	if _, err := s.c("password_resets").UpdateMany(ctx,
		bson.M{"staffId": st.ID, "usedAt": bson.M{"$exists": false}},
		bson.M{"$set": bson.M{"usedAt": now}},
	); err != nil {
		return LoginResult{}, err
	}
	s.notifyPasswordChanged(ctx, st, true)
	return s.Login(ctx, st.Email, password)
}
