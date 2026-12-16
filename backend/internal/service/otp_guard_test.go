package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
)

// clock lets a test move time forward.
func (s *Service) clock(start time.Time) func(time.Duration) {
	now := start
	s.Now = func() time.Time { return now }
	return func(d time.Duration) { now = now.Add(d) }
}

func TestOTPLimitsPerNumber(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	tick := s.clock(time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC))
	tok := w.table.Token

	first, err := s.RequestOTP(ctx, tok, "024 123 4567", "")
	if err != nil || first.DevCode == "" {
		t.Fatalf("first code: %v", err)
	}
	// The same number written another way is the same number.
	_, err = s.RequestOTP(ctx, tok, "+233 24 123 4567", "")
	wantStatus(t, "second code within a minute", err, 429)

	// A code asked for in local format verifies in international format.
	if _, err := s.VerifyOTP(ctx, tok, VerifyInput{Phone: "+233241234567", Code: first.DevCode, Name: "Ama", Consent: true}); err != nil {
		t.Fatalf("verify across formats: %v", err)
	}

	for i := 2; i <= otpPerNumberHour; i++ {
		tick(otpResendGap + time.Second)
		if _, err := s.RequestOTP(ctx, tok, "0241234567", ""); err != nil {
			t.Fatalf("code %d: %v", i, err)
		}
	}
	tick(otpResendGap + time.Second)
	_, err = s.RequestOTP(ctx, tok, "0241234567", "")
	wantStatus(t, "over the hourly limit", err, 429)

	_, err = s.RequestOTP(ctx, tok, "+44 7700 900123", "")
	wantStatus(t, "foreign number", err, 400)
	_, err = s.RequestOTP(ctx, tok, "12", "")
	wantStatus(t, "too short", err, 400)

	// Records clean themselves up.
	n, _ := s.c("otp_codes").CountDocuments(ctx, bson.M{"tableId": w.table.ID})
	if n != int64(otpPerNumberHour) {
		t.Fatalf("every code should be stored with its table: %d", n)
	}
}

func TestOTPLimitsPerTableAndCredits(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	s.clock(time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC))
	tok := w.table.Token

	// One QR code can't be used to text a long list of numbers.
	for i := 0; i < otpPerTableHour; i++ {
		if _, err := s.RequestOTP(ctx, tok, fmt.Sprintf("02412300%02d", i), ""); err != nil {
			t.Fatalf("number %d: %v", i, err)
		}
	}
	_, err := s.RequestOTP(ctx, tok, "0241239999", "")
	wantStatus(t, "table over its hourly limit", err, 429)

	// With no message allowance left, no text is sent; email still works.
	s2 := newSvc(t)
	w2 := s2.boot(t, model.PlanPro)
	s2.clock(time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC))
	spec := model.PlanSpecFor(model.PlanPro)
	if _, err := s2.c("restaurants").UpdateByID(ctx, w2.rest.ID, bson.M{"$set": bson.M{
		"messagesUsedMonth": spec.MonthlyMessages, "extraMessageCredits": 0, "messageCredits": 0,
	}}); err != nil {
		t.Fatal(err)
	}
	s2.invalidateRestaurant(ctx, w2.rest.ID)
	_, err = s2.RequestOTP(ctx, w2.table.Token, "0241234567", "")
	wantStatus(t, "no allowance for texts", err, 409)
	if _, err := s2.RequestOTP(ctx, w2.table.Token, "", "ama@example.com"); err != nil {
		t.Fatalf("email code without allowance: %v", err)
	}
	n, _ := s2.c("otp_codes").CountDocuments(ctx, bson.M{"destination": "233241234567"})
	if n != 0 {
		t.Fatal("a refused text must not be recorded as sent")
	}
}

func TestWaiterCallNotRungTwice(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanStarter)
	ctx := context.Background()
	tick := s.clock(time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC))

	a, _, err := s.CallWaiter(ctx, w.table.Token, model.ReasonWater)
	if err != nil {
		t.Fatal(err)
	}
	b, msg, err := s.CallWaiter(ctx, w.table.Token, model.ReasonWater)
	if err != nil || b.ID != a.ID || msg == "" {
		t.Fatalf("repeat tap should return the open call: %v %v", b.ID, err)
	}
	if c, _, _ := s.CallWaiter(ctx, w.table.Token, model.ReasonBill); c.ID == a.ID {
		t.Fatal("a different request is a new call")
	}
	tick(16 * time.Minute)
	if d, _, _ := s.CallWaiter(ctx, w.table.Token, model.ReasonWater); d.ID == a.ID {
		t.Fatal("an old call nobody closed must not block the table")
	}
}
