package service

import (
	"context"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestReceiptLookupNeedsCode(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	tick := s.clock(time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC))

	// The same guest at two restaurants, saved in two formats.
	otherRest := primitive.NewObjectID()
	for _, g := range []struct {
		rest  primitive.ObjectID
		phone string
		num   string
	}{{w.rest.ID, "0241234567", "NBL-900001"}, {otherRest, "+233241234567", "NBL-900002"}} {
		p := model.GuestProfile{ID: primitive.NewObjectID(), RestaurantID: g.rest, Name: "Ama", Phone: g.phone, UnsubToken: g.num}
		if _, err := s.c("guest_profiles").InsertOne(ctx, p); err != nil {
			t.Fatal(err)
		}
		r := model.Receipt{ID: primitive.NewObjectID(), OrderID: primitive.NewObjectID(), RestaurantID: g.rest, Number: g.num, GuestProfileID: p.ID, CreatedAt: s.now()}
		if _, err := s.c("receipts").InsertOne(ctx, r); err != nil {
			t.Fatal(err)
		}
	}

	// Without a pass there's nothing to see.
	_, err := s.ReceiptsForLookup(ctx, "")
	wantStatus(t, "no pass", err, 401)
	guestTok, _ := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.SignGuest(w.guest, time.Hour)
	_, err = s.ReceiptsForLookup(ctx, guestTok)
	wantStatus(t, "a table sign-in is not a receipts pass", err, 401)

	// A number with no receipts gets the same answer but no text.
	none, err := s.RequestReceiptCode(ctx, "020 111 2222")
	if err != nil || !none.Sent || none.DevCode != "" {
		t.Fatalf("unknown number: %+v %v", none, err)
	}
	if n, _ := s.c("messages").CountDocuments(ctx, bson.M{"to": "233201112222"}); n != 0 {
		t.Fatal("a number with no receipts must not be texted")
	}

	// A table code for the same number can't open receipts.
	table, err := s.RequestOTP(ctx, w.table.Token, "0241234567", "")
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.VerifyReceiptCode(ctx, "0241234567", table.DevCode)
	wantStatus(t, "table code used for receipts", err, 400)

	tick(otpResendGap + time.Second)
	sent, err := s.RequestReceiptCode(ctx, "+233 24 123 4567")
	if err != nil || sent.DevCode == "" {
		t.Fatalf("code: %+v %v", sent, err)
	}
	_, err = s.VerifyReceiptCode(ctx, "0241234567", "000000")
	wantStatus(t, "wrong code", err, 400)

	got, err := s.VerifyReceiptCode(ctx, "0241234567", sent.DevCode)
	if err != nil || len(got.Receipts) != 2 || got.Token == "" {
		t.Fatalf("both restaurants' receipts, any format: %d %v", len(got.Receipts), err)
	}
	again, err := s.ReceiptsForLookup(ctx, got.Token)
	if err != nil || len(again) != 2 {
		t.Fatalf("the pass lists them again: %d %v", len(again), err)
	}
	_, err = s.VerifyReceiptCode(ctx, "0241234567", sent.DevCode)
	wantStatus(t, "a code works once", err, 400)
}

func TestReceiptLookupForeignNumberMessage(t *testing.T) {
	s := newSvc(t)
	_, err := s.RequestReceiptCode(context.Background(), "+44 7700 900123")
	if op := wantStatus(t, "foreign number", err, 400); op.Msg != "We can only text codes to local numbers. Ask the restaurant to resend your receipt." {
		t.Fatal(op.Msg)
	}
}
