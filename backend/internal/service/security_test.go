package service

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
)

// fakeMailer records what would have been sent.
type fakeMailer struct {
	mu     sync.Mutex
	emails []messaging.Email
	subs   map[string]bool
	fail   bool
}

func (f *fakeMailer) Name() string { return "fake" }

func (f *fakeMailer) SendEmail(_ context.Context, e messaging.Email) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.fail {
		return "", &messaging.ResendError{Status: 500, Message: "down"}
	}
	f.emails = append(f.emails, e)
	return "fake-id", nil
}

func (f *fakeMailer) Subscribe(_ context.Context, email, _ string, on bool) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.subs == nil {
		f.subs = map[string]bool{}
	}
	f.subs[email] = on
	return nil
}

func (f *fakeMailer) last(subject string) (messaging.Email, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := len(f.emails) - 1; i >= 0; i-- {
		if strings.Contains(f.emails[i].Subject, subject) {
			return f.emails[i], true
		}
	}
	return messaging.Email{}, false
}

func tokenFrom(link string) string {
	return link[strings.Index(link, "token=")+len("token="):]
}

func TestPasswordRules(t *testing.T) {
	for _, bad := range []string{"password123", "Qwertyuiop", "12345678", "aaaaaaaaaa", "abcdefghij", "98765432"} {
		if validPassword(bad) == nil {
			t.Errorf("%q should be refused as common", bad)
		}
	}
	if err := strongPassword("kofi-mensah-2026", "kofi.mensah@harbour.test"); err != nil {
		t.Errorf("a password containing only part of the email is fine here: %v", err)
	}
	if strongPassword("my kofimensah key", "kofimensah@harbour.test") == nil {
		t.Error("a password containing the email name should be refused")
	}
	if strongPassword("harbour counter", "kofi@harbour.test", "Kofi", "Harbour Counter") == nil {
		t.Error("the restaurant name on its own should be refused")
	}
	if err := strongPassword("blue-kettle-morning", "kofi@harbour.test", "Kofi"); err != nil {
		t.Errorf("a passphrase should pass: %v", err)
	}
}

// Needs MongoDB, like the flow tests.
func TestSignupVerificationAndSessions(t *testing.T) {
	s := newSvc(t)
	mail := &fakeMailer{}
	s.Mailer = mail
	ctx := context.Background()

	in := SignupInput{RestaurantName: "Coal Pot", Name: "Yaw Boateng", Email: "yaw@coalpot.test", Password: "smoky-coal-pot-7", Newsletter: true}
	if _, err := s.Signup(ctx, in); err == nil || !strings.Contains(err.Error(), "Terms") {
		t.Fatalf("signup without accepting the terms should be refused, got %v", err)
	}
	in.AcceptTerms = true
	weak := in
	weak.Password = "password123"
	if _, err := s.Signup(ctx, weak); err == nil {
		t.Fatal("a common password should be refused at signup")
	}
	out, err := s.Signup(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	if out.Staff.EmailVerified || out.Staff.TermsVersion != TermsVersion || out.Staff.TermsAcceptedAt == nil || !out.Staff.Newsletter {
		t.Fatalf("signup should record consent and start unverified: %+v", out.Staff)
	}
	if !mail.subs["yaw@coalpot.test"] {
		t.Error("newsletter opt-in should reach the mailing list")
	}
	email, ok := mail.last("Confirm your email")
	if !ok || !strings.Contains(email.HTML, "/verify-email?token=") || email.Text == "" {
		t.Fatalf("verification email not sent: %+v", mail.emails)
	}
	// The message log keeps the subject, never the link.
	var logged model.Message
	if err := s.c("messages").FindOne(ctx, bson.M{"kind": "verify_email"}).Decode(&logged); err != nil || strings.Contains(logged.Body, "token=") {
		t.Fatalf("message log should not hold the link: %+v %v", logged, err)
	}
	actor := Actor{RestaurantID: out.Restaurant.ID, StaffID: out.Staff.ID, Role: model.RoleOwner}

	// Resend is throttled.
	if _, err := s.ResendVerification(ctx, actor); err == nil {
		t.Fatal("a resend straight after signup should wait a minute")
	}

	// A typo can be fixed before confirming; the old link then stops working.
	oldLink := out.DevLink
	_, _ = s.c("email_verifications").UpdateMany(ctx, bson.M{}, bson.M{"$set": bson.M{"createdAt": time.Now().Add(-2 * time.Minute)}})
	changed, err := s.ChangeUnverifiedEmail(ctx, actor, "Yaw@CoalPot.test ")
	if err == nil {
		t.Fatal("the same address in another case should be refused as unchanged")
	}
	_, _ = s.c("email_verifications").UpdateMany(ctx, bson.M{}, bson.M{"$set": bson.M{"createdAt": time.Now().Add(-2 * time.Minute)}})
	changed, err = s.ChangeUnverifiedEmail(ctx, actor, "owner@coalpot.test")
	if err != nil || changed.Staff.Email != "owner@coalpot.test" || changed.DevLink == "" {
		t.Fatalf("change email: %+v %v", changed, err)
	}
	if _, err := s.VerifyEmail(ctx, tokenFrom(oldLink)); err == nil {
		t.Fatal("a link sent to the old address should not verify the new one")
	}
	verified, err := s.VerifyEmail(ctx, tokenFrom(changed.DevLink))
	if err != nil || !verified.Staff.EmailVerified || verified.Token == "" {
		t.Fatalf("verify: %+v %v", verified, err)
	}
	if _, err := s.VerifyEmail(ctx, tokenFrom(changed.DevLink)); err == nil {
		t.Fatal("a verification link must work once")
	}
	if _, err := s.ResendVerification(ctx, actor); err == nil {
		t.Fatal("no resend once verified")
	}

	// Sessions: a token stays valid until the password changes or everyone is signed out.
	st, _ := s.staffByID(ctx, out.Staff.ID)
	if _, err := s.CheckSession(ctx, st.ID, st.SessionVersion); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ChangePassword(ctx, actor, "wrong-current-pw", "new-coal-pot-8"); err == nil {
		t.Fatal("a wrong current password should be refused")
	}
	if _, err := s.ChangePassword(ctx, actor, "smoky-coal-pot-7", "smoky-coal-pot-7"); err == nil {
		t.Fatal("the same password again should be refused")
	}
	res, err := s.ChangePassword(ctx, actor, "smoky-coal-pot-7", "new-coal-pot-8")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CheckSession(ctx, st.ID, st.SessionVersion); err == nil {
		t.Fatal("old sessions should end when the password changes")
	}
	if _, ok := mail.last("password was changed"); !ok {
		t.Error("a password change should send a security notice")
	}
	after, _ := s.staffByID(ctx, st.ID)
	if _, err := s.CheckSession(ctx, st.ID, after.SessionVersion); err != nil || res.Token == "" {
		t.Fatalf("the new session should be valid: %v", err)
	}
	if _, err := s.SignOutEverywhere(ctx, actor); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CheckSession(ctx, st.ID, after.SessionVersion); err == nil {
		t.Fatal("sign out everywhere should end other sessions")
	}

	// Newsletter choice can be changed later.
	if st, err := s.SetNewsletter(ctx, actor, false); err != nil || st.Newsletter || mail.subs["owner@coalpot.test"] {
		t.Fatalf("unsubscribe: %+v %v", st, err)
	}
}

// Needs MongoDB, like the flow tests.
func TestLoginLockoutAndTiming(t *testing.T) {
	s := newSvc(t)
	ctx := context.Background()
	out, err := s.Signup(ctx, SignupInput{RestaurantName: "Kenkey House", Name: "Esi", Email: "esi@kenkey.test", Password: "corn-dough-9", AcceptTerms: true})
	if err != nil {
		t.Fatal(err)
	}
	// Unverified people can still sign in; the API limits what they reach.
	if res, err := s.Login(ctx, "esi@kenkey.test", "corn-dough-9"); err != nil || res.Staff.EmailVerified {
		t.Fatalf("unverified sign in: %+v %v", res.Staff, err)
	}
	if _, err := s.Login(ctx, "nobody@kenkey.test", "corn-dough-9"); err == nil || !strings.Contains(err.Error(), "don't match") {
		t.Fatalf("unknown email should get the same answer as a wrong password, got %v", err)
	}
	for i := 0; i < MaxFailedLogins; i++ {
		if _, err := s.Login(ctx, "esi@kenkey.test", "not-the-password"); err == nil {
			t.Fatal("wrong password accepted")
		}
	}
	if _, err := s.Login(ctx, "esi@kenkey.test", "corn-dough-9"); err == nil || !strings.Contains(err.Error(), "Try again in") {
		t.Fatalf("the account should be locked after %d wrong passwords, got %v", MaxFailedLogins, err)
	}
	// The lock expires.
	s.Now = func() time.Time { return time.Now().Add(LockoutPeriod + time.Minute) }
	if _, err := s.Login(ctx, "esi@kenkey.test", "corn-dough-9"); err != nil {
		t.Fatalf("sign in after the lock ends: %v", err)
	}
	s.Now = nil

	// A password reset lifts a lock, confirms the email and ends old sessions.
	for i := 0; i < MaxFailedLogins; i++ {
		_, _ = s.Login(ctx, "esi@kenkey.test", "not-the-password")
	}
	req, err := s.RequestPasswordReset(ctx, "esi@kenkey.test")
	if err != nil || req.DevLink == "" {
		t.Fatalf("reset request: %+v %v", req, err)
	}
	before, _ := s.staffByID(ctx, out.Staff.ID)
	if _, err := s.ResetPassword(ctx, tokenFrom(req.DevLink), "fresh-kenkey-10"); err != nil {
		t.Fatalf("reset should work while locked: %v", err)
	}
	st, _ := s.staffByID(ctx, out.Staff.ID)
	if st.LockedUntil != nil || !st.EmailVerified || st.SessionVersion != before.SessionVersion+1 {
		t.Fatalf("after reset: locked=%v verified=%v version=%d", st.LockedUntil, st.EmailVerified, st.SessionVersion)
	}
}

// Needs MongoDB, like the flow tests.
func TestSupportRequest(t *testing.T) {
	s := newSvc(t)
	mail := &fakeMailer{}
	s.Mailer = mail
	s.Cfg.SupportEmail = "support@nibbl.test"
	ctx := context.Background()
	if err := s.SubmitSupport(ctx, SupportInput{Name: "Ama", Email: "ama@x.test", Topic: "nope", Message: "Help me please"}); err == nil {
		t.Error("an unknown topic should be refused")
	}
	if err := s.SubmitSupport(ctx, SupportInput{Name: "Bot", Email: "bot@x.test", Topic: "other", Message: "spam spam spam", Website: "http://spam.test"}); err != nil {
		t.Fatal(err)
	}
	if len(mail.emails) != 0 {
		t.Fatal("a filled honeypot should send nothing")
	}
	if err := s.SubmitSupport(ctx, SupportInput{Name: "Ama", Email: "ama@x.test", Topic: "account", Message: "I can't find the reset email."}); err != nil {
		t.Fatal(err)
	}
	e, ok := mail.last("[Support #")
	if !ok || e.To != "support@nibbl.test" || e.ReplyTo != "ama@x.test" {
		t.Fatalf("support email: %+v", e)
	}
	reply, ok := mail.last("We got your message")
	if !ok || reply.To != "ama@x.test" || reply.ReplyTo != "support@nibbl.test" || !strings.Contains(reply.Text, "I can't find the reset email.") {
		t.Fatalf("support auto-reply: %+v", reply)
	}
	if n, _ := s.c("support_requests").CountDocuments(ctx, bson.M{}); n != 1 {
		t.Fatalf("expected 1 stored request, got %d", n)
	}
}
