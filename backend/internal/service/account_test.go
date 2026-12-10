package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
)

func TestSlugify(t *testing.T) {
	cases := map[string]string{
		"Olive & Oak":        "olive-oak",
		"  Harbour Counter ": "harbour-counter",
		"Café Río":           "cafe-rio",
		"!!!":                "restaurant",
		"Mama's Kitchen #2":  "mama-s-kitchen-2",
	}
	for in, want := range cases {
		if got := Slugify(in); got != want {
			t.Errorf("Slugify(%q) = %q, want %q", in, got, want)
		}
	}
	long := Slugify("a very long restaurant name that keeps going and going past the limit")
	if len(long) > 48 || long[len(long)-1] == '-' {
		t.Errorf("long slug not trimmed: %q", long)
	}
}

func TestValidEmail(t *testing.T) {
	for _, ok := range []string{"owner@oliveandoak.test", "a.b+c@example.com"} {
		if !validEmail(ok) {
			t.Errorf("%q should be valid", ok)
		}
	}
	for _, bad := range []string{"", "owner", "owner@", "Owner <owner@x.com>", "owner@localhost"} {
		if validEmail(bad) {
			t.Errorf("%q should be invalid", bad)
		}
	}
}

func TestValidPassword(t *testing.T) {
	if validPassword("short") == nil {
		t.Error("short password should fail")
	}
	if validPassword("long-enough") != nil {
		t.Error("8+ characters should pass")
	}
	long := make([]byte, MaxPasswordLen+1)
	for i := range long {
		long[i] = 'a'
	}
	if validPassword(string(long)) == nil {
		t.Error("password over bcrypt's limit should fail")
	}
}

// Needs MongoDB, like the flow tests.
func TestSignupAndPasswordReset(t *testing.T) {
	s := newSvc(t)
	ctx := context.Background()

	in := SignupInput{RestaurantName: "Harbour Counter", Name: "Kofi", Email: "Kofi@Harbour.test", Password: "first-pass", AcceptTerms: true}
	out, err := s.Signup(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	if out.Token == "" || out.Restaurant.Plan != model.PlanStarter || out.Staff.Role != model.RoleOwner || out.Staff.Email != "kofi@harbour.test" {
		t.Fatalf("unexpected signup result: %+v", out)
	}
	if len(out.Branches) != 1 || out.Restaurant.Slug != "harbour-counter" {
		t.Fatalf("expected one branch and slug harbour-counter, got %d / %q", len(out.Branches), out.Restaurant.Slug)
	}

	// Same email again is refused; same name gets its own slug.
	if _, err := s.Signup(ctx, in); err == nil {
		t.Fatal("duplicate email should be refused")
	}
	other, err := s.Signup(ctx, SignupInput{RestaurantName: "Harbour Counter", Name: "Ama", Email: "ama@harbour.test", Password: "another-pass", AcceptTerms: true})
	if err != nil {
		t.Fatal(err)
	}
	if other.Restaurant.Slug == out.Restaurant.Slug {
		t.Fatal("second restaurant should get a different slug")
	}

	// Unknown email answers the same way and sends nothing.
	if r, err := s.RequestPasswordReset(ctx, "nobody@harbour.test"); err != nil || r.DevLink != "" {
		t.Fatalf("unknown email: %+v %v", r, err)
	}

	req, err := s.RequestPasswordReset(ctx, "kofi@harbour.test")
	if err != nil || req.DevLink == "" {
		t.Fatalf("reset request: %+v %v", req, err)
	}
	token := req.DevLink[strings.Index(req.DevLink, "token=")+len("token="):]

	// A second request inside the cooldown doesn't send another link.
	if again, _ := s.RequestPasswordReset(ctx, "kofi@harbour.test"); again.DevLink != "" {
		t.Fatal("reset inside cooldown should not send a new link")
	}
	n, _ := s.c("messages").CountDocuments(ctx, bson.M{"kind": "password_reset", "to": "kofi@harbour.test"})
	if n != 1 {
		t.Fatalf("expected one reset email, got %d", n)
	}

	if _, err := s.ResetPassword(ctx, token, "short"); err == nil {
		t.Fatal("short password should be refused")
	}
	res, err := s.ResetPassword(ctx, token, "second-pass")
	if err != nil || res.Token == "" {
		t.Fatalf("reset: %+v %v", res, err)
	}
	if _, err := s.ResetPassword(ctx, token, "third-pass"); err == nil {
		t.Fatal("a reset link must work only once")
	}
	if _, err := s.Login(ctx, "kofi@harbour.test", "first-pass"); err == nil {
		t.Fatal("old password should stop working")
	}
	if _, err := s.Login(ctx, "kofi@harbour.test", "second-pass"); err != nil {
		t.Fatal(err)
	}

	// An expired link is refused.
	s.Now = func() time.Time { return time.Now().Add(2 * time.Hour) }
	req2, _ := s.RequestPasswordReset(ctx, "ama@harbour.test")
	s.Now = nil
	tok2 := req2.DevLink[strings.Index(req2.DevLink, "token=")+len("token="):]
	_, _ = s.c("password_resets").UpdateMany(ctx, bson.M{}, bson.M{"$set": bson.M{"expiresAt": time.Now().Add(-time.Minute)}})
	if _, err := s.ResetPassword(ctx, tok2, "new-ama-pass"); err == nil {
		t.Fatal("expired link should be refused")
	}
}
