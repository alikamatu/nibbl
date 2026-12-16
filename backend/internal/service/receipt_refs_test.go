package service

import (
	"context"
	"regexp"
	"testing"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func receiptFor(t *testing.T, s *Service, orderID primitive.ObjectID) model.Receipt {
	t.Helper()
	var rec model.Receipt
	if err := s.c("receipts").FindOne(context.Background(), bson.M{"orderId": orderID}).Decode(&rec); err != nil {
		t.Fatal(err)
	}
	return rec
}

func TestReceiptNumbersUniqueAcrossRestaurants(t *testing.T) {
	s := newSvc(t)
	a := s.boot(t, model.PlanPro)
	b := s.boot(t, model.PlanPro)
	ctx := context.Background()

	// Both restaurants' first receipts: before, the second failed as a duplicate.
	ra := receiptFor(t, s, a.orderPaid(t, "").ID)
	rb := receiptFor(t, s, b.orderPaid(t, "").ID)
	shape := regexp.MustCompile(`^[A-Z2-9]{4}-\d{6}$`)
	if !shape.MatchString(ra.Number) || !shape.MatchString(rb.Number) || ra.Number == rb.Number {
		t.Fatalf("numbers: %q %q", ra.Number, rb.Number)
	}
	if ra.Number[:4] == rb.Number[:4] {
		t.Fatal("each restaurant needs its own prefix")
	}
	// The restaurant keeps its prefix and the count goes on.
	ra2 := receiptFor(t, s, a.orderPaid(t, "").ID)
	if ra2.Number[:4] != ra.Number[:4] || ra2.Number <= ra.Number {
		t.Fatalf("next number: %q after %q", ra2.Number, ra.Number)
	}

	// Public links: the token opens it; the number doesn't.
	if len(ra.LinkToken) != 24 {
		t.Fatalf("link token: %q", ra.LinkToken)
	}
	if got, err := s.ReceiptByRef(ctx, ra.LinkToken); err != nil || got.ID != ra.ID {
		t.Fatalf("open by token: %v", err)
	}
	_, err := s.ReceiptByRef(ctx, ra.Number)
	wantStatus(t, "open a new receipt by its number", err, 404)
	if ra.VerifyURL != "" && ra.VerifyURL != s.Cfg.AppBaseURL+"/verify/"+ra.LinkToken {
		t.Fatalf("verify QR must use the token: %q", ra.VerifyURL)
	}
}

func TestBackfillKeepsOldLinksWorking(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()

	// A receipt and restaurant from before this change.
	old := model.Receipt{ID: primitive.NewObjectID(), OrderID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Number: "NBL-000007"}
	if _, err := s.c("receipts").InsertOne(ctx, old); err != nil {
		t.Fatal(err)
	}
	_, err := s.ReceiptByRef(ctx, "NBL-000007")
	wantStatus(t, "before the backfill nothing is marked as an old link", err, 404)

	if err := s.BackfillReceiptRefs(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := s.ReceiptByRef(ctx, "NBL-000007")
	if err != nil || got.ID != old.ID || got.LinkToken == "" {
		t.Fatalf("old number link after backfill: %+v %v", got, err)
	}
	if byTok, err := s.ReceiptByRef(ctx, got.LinkToken); err != nil || byTok.ID != old.ID {
		t.Fatalf("old receipt by its new token: %v", err)
	}
	var rest model.Restaurant
	_ = s.c("restaurants").FindOne(ctx, bson.M{"_id": w.rest.ID}).Decode(&rest)
	if len(rest.ReceiptPrefix) != receiptPrefixLen {
		t.Fatalf("restaurant prefix: %q", rest.ReceiptPrefix)
	}
	// Running again changes nothing.
	if err := s.BackfillReceiptRefs(ctx); err != nil {
		t.Fatal(err)
	}
	again, _ := s.ReceiptByRef(ctx, "NBL-000007")
	var rest2 model.Restaurant
	_ = s.c("restaurants").FindOne(ctx, bson.M{"_id": w.rest.ID}).Decode(&rest2)
	if again.LinkToken != got.LinkToken || rest2.ReceiptPrefix != rest.ReceiptPrefix {
		t.Fatal("the backfill must be safe to repeat")
	}
}
