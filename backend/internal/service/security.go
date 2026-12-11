package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func returnAfter() *options.FindOneAndUpdateOptions {
	return options.FindOneAndUpdate().SetReturnDocument(options.After)
}

const (
	// MaxFailedLogins wrong passwords in a row lock the account for LockoutPeriod.
	MaxFailedLogins = 5
	LockoutPeriod   = 15 * time.Minute

	verifyTTL      = 24 * time.Hour
	verifyCooldown = time.Minute
	verifyPerHour  = 5
)

// EmailVerification is one emailed verification link. Only its SHA-256 is stored.
type EmailVerification struct {
	ID        primitive.ObjectID `bson:"_id"`
	StaffID   primitive.ObjectID `bson:"staffId"`
	Email     string             `bson:"email"`
	TokenHash string             `bson:"tokenHash"`
	ExpiresAt time.Time          `bson:"expiresAt"`
	UsedAt    *time.Time         `bson:"usedAt,omitempty"`
	CreatedAt time.Time          `bson:"createdAt"`
}

// LinkResult answers a request that emails a link. DevLink is set only in development.
type LinkResult struct {
	DevLink string `json:"devLink,omitempty"`
}

func lockedError(left time.Duration) error {
	mins := int(math.Ceil(left.Minutes()))
	if mins < 1 {
		mins = 1
	}
	unit := "minutes"
	if mins == 1 {
		unit = "minute"
	}
	return E(423, fmt.Sprintf("Too many wrong passwords. Try again in %d %s, or reset your password.", mins, unit))
}

func (s *Service) recordFailedLogin(ctx context.Context, st model.Staff, now time.Time) {
	var after model.Staff
	err := s.c("staff").FindOneAndUpdate(ctx, bson.M{"_id": st.ID},
		bson.M{"$inc": bson.M{"failedLogins": 1}}, returnAfter()).Decode(&after)
	if err == nil && after.FailedLogins >= MaxFailedLogins {
		until := now.Add(LockoutPeriod)
		_, _ = s.c("staff").UpdateByID(ctx, st.ID, bson.M{"$set": bson.M{"lockedUntil": until, "failedLogins": 0}})
		s.notify(ctx, after, s.brand().AccountLocked(person(after), MaxFailedLogins, LockoutPeriod, s.origin(ctx)))
	}
}

func firstName(name string) string {
	if f := strings.Fields(name); len(f) > 0 {
		return f[0]
	}
	return "there"
}

func (s *Service) mailer() messaging.Mailer {
	if s.Mailer == nil {
		return messaging.LogMailer{}
	}
	return s.Mailer
}

// Client is who made a request: shown in security emails.
type Client struct{ IP, UserAgent string }

type clientKey struct{}

// WithClient records the caller's IP and browser for security emails.
func WithClient(ctx context.Context, c Client) context.Context {
	return context.WithValue(ctx, clientKey{}, c)
}

func (s *Service) origin(ctx context.Context) messaging.Origin {
	c, _ := ctx.Value(clientKey{}).(Client)
	return messaging.Origin{At: s.now(), IP: c.IP, UserAgent: c.UserAgent}
}

// brand is what the email templates need to link back to the app.
func (s *Service) brand() messaging.Brand {
	return messaging.Brand{
		AppURL:       s.Cfg.AppBaseURL,
		AssetURL:     s.Cfg.EmailAssetURL,
		LogoURL:      s.Cfg.EmailLogoURL,
		LogoDarkURL:  s.Cfg.EmailLogoDarkURL,
		SupportEmail: s.Cfg.SupportEmail,
		Now:          s.now,
	}
}

func (s *Service) restaurantName(ctx context.Context, id primitive.ObjectID) string {
	if r, err := s.restaurant(ctx, id); err == nil && r.Name != "" {
		return r.Name
	}
	return "your restaurant"
}

func (s *Service) venueFor(ctx context.Context, id primitive.ObjectID) *messaging.Venue {
	if id.IsZero() {
		return nil
	}
	r, err := s.restaurant(ctx, id)
	if err != nil || r.Name == "" {
		return nil
	}
	return &messaging.Venue{
		Name:    r.Name,
		LogoURL: r.LogoURL,
		Primary: r.BrandColor,
		Accent:  r.BrandAccent,
		Surface: r.BrandSurface,
	}
}

func person(st model.Staff) messaging.Person { return messaging.Person{Name: st.Name, Email: st.Email} }

// sendEmail delivers a branded email to a staff member and records that it was
// sent. The log keeps the subject only: links in the body are secrets.
func (s *Service) sendEmail(ctx context.Context, st model.Staff, m messaging.Message, idem string) error {
	if m.ReplyTo == "" {
		m.ReplyTo = s.Cfg.SupportEmail
	}
	if m.Venue == nil && !st.RestaurantID.IsZero() {
		m.Venue = s.venueFor(ctx, st.RestaurantID)
	}
	msg := model.Message{
		ID: primitive.NewObjectID(), RestaurantID: st.RestaurantID, Channel: "email", To: st.Email,
		Body: m.Subject, Kind: m.Kind, Status: "sent", CreatedAt: s.now(),
	}
	ref, err := s.mailer().SendEmail(ctx, m.Email(s.brand(), st.Email, m.Kind+"-"+idem))
	if err != nil {
		msg.Status, msg.Error = "failed", err.Error()
	} else {
		msg.ProviderRef = ref
		if ref == "log" {
			msg.Status = "logged"
		}
	}
	if _, logErr := s.c("messages").InsertOne(ctx, msg); logErr != nil {
		log.Printf("message log: %v", logErr)
	}
	if err != nil {
		return E(502, "We couldn't send the email just now. Try again in a minute.")
	}
	return nil
}

// notify sends an email that mustn't block the action that caused it.
func (s *Service) notify(ctx context.Context, st model.Staff, m messaging.Message) {
	if err := s.sendEmail(ctx, st, m, primitive.NewObjectID().Hex()); err != nil {
		log.Printf("%s email: %v", m.Kind, err)
	}
}

// sendGuestEmail sends a restaurant-branded HTML+text email to a guest via
// Mailer (Resend in production, LogMailer locally) and logs it in messages.
func (s *Service) sendGuestEmail(ctx context.Context, rest model.Restaurant, guestID, campaignID primitive.ObjectID, to string, m messaging.Message) error {
	if m.Venue == nil && rest.Name != "" {
		m.Venue = &messaging.Venue{
			Name:    rest.Name,
			LogoURL: rest.LogoURL,
			Primary: rest.BrandColor,
			Accent:  rest.BrandAccent,
			Surface: rest.BrandSurface,
		}
	}
	if m.ReplyTo == "" {
		if rest.ContactEmail != "" {
			m.ReplyTo = rest.ContactEmail
		} else {
			m.ReplyTo = s.Cfg.SupportEmail
		}
	}
	id := primitive.NewObjectID()
	msg := model.Message{
		ID: id, RestaurantID: rest.ID, CampaignID: campaignID, GuestProfileID: guestID,
		Channel: "email", To: to, Body: m.Subject, Kind: m.Kind, Status: "sent", Provider: "resend", CreatedAt: s.now(),
	}
	ref, err := s.mailer().SendEmail(ctx, m.Email(s.brand(), to, m.Kind+"-"+id.Hex()))
	if err != nil {
		msg.Status, msg.Error = "failed", err.Error()
	} else {
		msg.ProviderRef = ref
		if ref == "log" {
			msg.Status = "logged"
			msg.Provider = "log"
		}
	}
	if _, logErr := s.c("messages").InsertOne(ctx, msg); logErr != nil {
		log.Printf("message log: %v", logErr)
	}
	return err
}

// sendVerification emails a fresh 24-hour link to confirm st's email.
// changed says the person is confirming a new address rather than signing up.
func (s *Service) sendVerification(ctx context.Context, st model.Staff, changed bool) (string, error) {
	now := s.now()
	token := auth.RandomHex(32)
	v := EmailVerification{
		ID: primitive.NewObjectID(), StaffID: st.ID, Email: st.Email,
		TokenHash: resetHash(token), ExpiresAt: now.Add(verifyTTL), CreatedAt: now,
	}
	if _, err := s.c("email_verifications").InsertOne(ctx, v); err != nil {
		return "", err
	}
	link := fmt.Sprintf("%s/verify-email?token=%s", s.Cfg.AppBaseURL, token)
	m := s.brand().VerifyEmail(person(st), s.restaurantName(ctx, st.RestaurantID), link, changed)
	return link, s.sendEmail(ctx, st, m, v.ID.Hex())
}

func (s *Service) notifyPasswordChanged(ctx context.Context, st model.Staff, viaReset bool) {
	s.notify(ctx, st, s.brand().PasswordChanged(person(st), s.origin(ctx), viaReset))
}

func (s *Service) syncNewsletter(ctx context.Context, st model.Staff) {
	if err := s.mailer().Subscribe(ctx, st.Email, firstName(st.Name), st.Newsletter); err != nil {
		log.Printf("newsletter sync: %v", err)
	}
}

func (s *Service) staffByID(ctx context.Context, id primitive.ObjectID) (model.Staff, error) {
	var st model.Staff
	err := s.c("staff").FindOne(ctx, bson.M{"_id": id}).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return st, E(401, "Sign in to continue.")
	}
	return st, err
}

// CheckSession confirms a sign-in token still stands: the account is active
// and no password change or "sign out everywhere" has happened since.
func (s *Service) CheckSession(ctx context.Context, staffID primitive.ObjectID, version int) (model.Staff, error) {
	st, err := s.staffByID(ctx, staffID)
	if err != nil {
		return st, err
	}
	if !st.Active || st.SessionVersion != version {
		return st, E(401, "You've been signed out. Sign in again to continue.")
	}
	return st, nil
}

// VerifyEmail spends a verification link and signs the person in.
func (s *Service) VerifyEmail(ctx context.Context, token string) (LoginResult, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return LoginResult{}, E(400, "That link isn't complete. Open it from your email again.")
	}
	now := s.now()
	var v EmailVerification
	err := s.c("email_verifications").FindOneAndUpdate(ctx,
		bson.M{"tokenHash": resetHash(token), "usedAt": bson.M{"$exists": false}, "expiresAt": bson.M{"$gt": now}},
		bson.M{"$set": bson.M{"usedAt": now}},
	).Decode(&v)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return LoginResult{}, E(400, "That link has expired or was already used. Sign in to get a new one.")
	}
	if err != nil {
		return LoginResult{}, err
	}
	var st model.Staff
	// The link only counts for the address it was sent to.
	err = s.c("staff").FindOneAndUpdate(ctx,
		bson.M{"_id": v.StaffID, "email": v.Email, "active": true},
		bson.M{"$set": bson.M{"emailVerified": true, "emailVerifiedAt": now}},
		options.FindOneAndUpdate().SetReturnDocument(options.Before),
	).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return LoginResult{}, E(400, "That link is for an email address that's no longer on the account.")
	}
	if err != nil {
		return LoginResult{}, err
	}
	firstTime := !st.EmailVerified
	st.EmailVerified, st.EmailVerifiedAt = true, &now
	if firstTime && st.Role == model.RoleOwner {
		s.notify(ctx, st, s.brand().Welcome(person(st), s.restaurantName(ctx, st.RestaurantID)))
	}
	return s.sessionFor(ctx, st)
}

// ResendVerification sends a new link, at most once a minute and five times an hour.
func (s *Service) ResendVerification(ctx context.Context, actor Actor) (LinkResult, error) {
	st, err := s.staffByID(ctx, actor.StaffID)
	if err != nil {
		return LinkResult{}, err
	}
	if st.EmailVerified {
		return LinkResult{}, E(409, "Your email is already confirmed.")
	}
	now := s.now()
	recent, err := s.c("email_verifications").CountDocuments(ctx, bson.M{"staffId": st.ID, "createdAt": bson.M{"$gt": now.Add(-verifyCooldown)}})
	if err != nil {
		return LinkResult{}, err
	}
	if recent > 0 {
		return LinkResult{}, E(429, "We just sent one. Wait a minute before asking again.")
	}
	hour, err := s.c("email_verifications").CountDocuments(ctx, bson.M{"staffId": st.ID, "createdAt": bson.M{"$gt": now.Add(-time.Hour)}})
	if err != nil {
		return LinkResult{}, err
	}
	if hour >= verifyPerHour {
		return LinkResult{}, E(429, "That's a lot of emails. Check your spam folder, or try again in an hour.")
	}
	link, err := s.sendVerification(ctx, st, false)
	if err != nil {
		return LinkResult{}, err
	}
	if s.Cfg.DevReturnOTP {
		return LinkResult{DevLink: link}, nil
	}
	return LinkResult{}, nil
}

// ChangeUnverifiedEmail fixes a mistyped email before it has been confirmed.
func (s *Service) ChangeUnverifiedEmail(ctx context.Context, actor Actor, email string) (LoginResult, error) {
	st, err := s.staffByID(ctx, actor.StaffID)
	if err != nil {
		return LoginResult{}, err
	}
	if st.EmailVerified {
		return LoginResult{}, E(409, "Your email is already confirmed.")
	}
	email = NormEmail(email)
	if !validEmail(email) {
		return LoginResult{}, E(400, "That email doesn't look right.")
	}
	if email == st.Email {
		return LoginResult{}, E(400, "That's the email already on your account.")
	}
	recent, err := s.c("email_verifications").CountDocuments(ctx, bson.M{"staffId": st.ID, "createdAt": bson.M{"$gt": s.now().Add(-verifyCooldown)}})
	if err != nil {
		return LoginResult{}, err
	}
	if recent > 0 {
		return LoginResult{}, E(429, "Wait a minute before changing your email again.")
	}
	_, err = s.c("staff").UpdateByID(ctx, st.ID, bson.M{"$set": bson.M{"email": email}})
	if mongo.IsDuplicateKeyError(err) {
		return LoginResult{}, E(409, "That email already has an account. Sign in with it instead.")
	}
	if err != nil {
		return LoginResult{}, err
	}
	st.Email = email
	out, err := s.sessionFor(ctx, st)
	if err != nil {
		return out, err
	}
	link, err := s.sendVerification(ctx, st, true)
	if err != nil {
		return out, err
	}
	if s.Cfg.DevReturnOTP {
		out.DevLink = link
	}
	return out, nil
}

// Account is the signed-in person's own record.
func (s *Service) Account(ctx context.Context, actor Actor) (model.Staff, error) {
	return s.staffByID(ctx, actor.StaffID)
}

// ChangePassword checks the current password, saves the new one and signs
// out every other device. Wrong current passwords count towards the lockout.
func (s *Service) ChangePassword(ctx context.Context, actor Actor, current, next string) (LoginResult, error) {
	st, err := s.staffByID(ctx, actor.StaffID)
	if err != nil {
		return LoginResult{}, err
	}
	now := s.now()
	if st.LockedUntil != nil && st.LockedUntil.After(now) {
		return LoginResult{}, lockedError(st.LockedUntil.Sub(now))
	}
	if !auth.CheckPassword(st.PasswordHash, current) {
		s.recordFailedLogin(ctx, st, now)
		return LoginResult{}, E(400, "Your current password isn't right.")
	}
	if current == next {
		return LoginResult{}, E(400, "Choose a password you haven't used here before.")
	}
	if err := strongPassword(next, st.Email, st.Name); err != nil {
		return LoginResult{}, err
	}
	hash, err := auth.HashPassword(next)
	if err != nil {
		return LoginResult{}, err
	}
	err = s.c("staff").FindOneAndUpdate(ctx, bson.M{"_id": st.ID},
		bson.M{"$set": bson.M{"passwordHash": hash, "passwordChangedAt": now, "failedLogins": 0}, "$inc": bson.M{"sessionVersion": 1}},
		returnAfter(),
	).Decode(&st)
	if err != nil {
		return LoginResult{}, err
	}
	s.notifyPasswordChanged(ctx, st, false)
	return s.sessionFor(ctx, st)
}

// SignOutEverywhere ends every other session and returns a fresh one for this device.
func (s *Service) SignOutEverywhere(ctx context.Context, actor Actor) (LoginResult, error) {
	var st model.Staff
	err := s.c("staff").FindOneAndUpdate(ctx, bson.M{"_id": actor.StaffID},
		bson.M{"$inc": bson.M{"sessionVersion": 1}}, returnAfter()).Decode(&st)
	if err != nil {
		return LoginResult{}, err
	}
	return s.sessionFor(ctx, st)
}

// SetNewsletter records the person's choice about product news.
func (s *Service) SetNewsletter(ctx context.Context, actor Actor, on bool) (model.Staff, error) {
	set := bson.M{"newsletter": on}
	if on {
		set["newsletterAt"] = s.now()
	}
	var st model.Staff
	err := s.c("staff").FindOneAndUpdate(ctx, bson.M{"_id": actor.StaffID}, bson.M{"$set": set}, returnAfter()).Decode(&st)
	if err != nil {
		return st, err
	}
	s.syncNewsletter(ctx, st)
	return st, nil
}

// SupportInput is a message from the contact form.
type SupportInput struct {
	Name    string `json:"name"`
	Email   string `json:"email"`
	Topic   string `json:"topic"`
	Message string `json:"message"`
	// Website is a hidden field. People leave it empty; bots fill it in.
	Website string `json:"website"`
}

var supportTopics = map[string]string{
	"account": "Signing in or my account", "billing": "Plans and billing",
	"setup": "Setting up my restaurant", "bug": "Something isn't working", "other": "Something else",
}

// SubmitSupport stores a support request and forwards it to the support inbox.
func (s *Service) SubmitSupport(ctx context.Context, in SupportInput) error {
	if strings.TrimSpace(in.Website) != "" {
		return nil // a bot: accept quietly, send nothing
	}
	name := strings.TrimSpace(in.Name)
	email := NormEmail(in.Email)
	msg := strings.TrimSpace(in.Message)
	topic, ok := supportTopics[in.Topic]
	switch {
	case name == "" || len([]rune(name)) > 80:
		return E(400, "Add your name.")
	case !validEmail(email):
		return E(400, "That email doesn't look right.")
	case !ok:
		return E(400, "Choose what it's about.")
	case len([]rune(msg)) < 10:
		return E(400, "Tell us a little more, so we can help.")
	case len([]rune(msg)) > 4000:
		return E(400, "Keep the message under 4,000 characters.")
	}
	now := s.now()
	id := primitive.NewObjectID()
	if _, err := s.c("support_requests").InsertOne(ctx, bson.M{
		"_id": id, "name": name, "email": email, "topic": in.Topic, "message": msg, "createdAt": now,
	}); err != nil {
		return err
	}
	// A short reference both sides can quote, e.g. #4F2A9C.
	ref := strings.ToUpper(id.Hex()[18:])
	b := s.brand()
	from := messaging.Person{Name: name, Email: email}
	notice := b.SupportNotice(from, ref, topic, msg, now, s.origin(ctx))
	if _, err := s.mailer().SendEmail(ctx, notice.Email(b, s.Cfg.SupportEmail, "support-"+id.Hex())); err != nil {
		// The request is saved, so it isn't lost.
		log.Printf("support email: %v", err)
	}
	reply := b.SupportReceived(from, ref, topic, msg, now)
	if _, err := s.mailer().SendEmail(ctx, reply.Email(b, email, "support-reply-"+id.Hex())); err != nil {
		log.Printf("support auto-reply: %v", err)
	}
	return nil
}

// RecordEmailEvent applies a verified Resend webhook: it updates the message
// log, and turns the newsletter off for anyone who bounces or marks us as spam.
func (s *Service) RecordEmailEvent(ctx context.Context, ev messaging.WebhookEvent) error {
	status := map[string]string{
		"email.sent": "sent", "email.delivered": "delivered", "email.delivery_delayed": "delayed",
		"email.bounced": "bounced", "email.complained": "complained", "email.failed": "failed",
	}[ev.Type]
	if status == "" || ev.Data.EmailID == "" {
		return nil // opens and clicks aren't tracked
	}
	if _, err := s.c("messages").UpdateMany(ctx, bson.M{"providerRef": ev.Data.EmailID},
		bson.M{"$set": bson.M{"status": status, "updatedAt": s.now()}}); err != nil {
		return err
	}
	if status != "bounced" && status != "complained" {
		return nil
	}
	for _, to := range ev.Data.To {
		email := NormEmail(to)
		var st model.Staff
		err := s.c("staff").FindOneAndUpdate(ctx, bson.M{"email": email, "newsletter": true},
			bson.M{"$set": bson.M{"newsletter": false, "newsletterAt": s.now()}}, returnAfter()).Decode(&st)
		if err == nil {
			s.syncNewsletter(ctx, st)
		}
	}
	return nil
}
