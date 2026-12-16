package service

import (
	"context"
	"crypto/rand"
	"encoding/base32"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Receipt numbers are "<prefix>-<count>", e.g. "K7QM-000482". The prefix is
// unique per restaurant, so two restaurants never print the same number.
// Public receipt links use a separate random token, so they can't be guessed
// by counting.

const receiptPrefixLen = 4

var linkEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

// newLinkToken is 120 random bits: 24 lower-case letters and digits.
func newLinkToken() string {
	b := make([]byte, 15)
	_, _ = rand.Read(b)
	return strings.ToLower(linkEncoding.EncodeToString(b))
}

// ReceiptLink is the public page for a receipt.
func (s *Service) ReceiptLink(rec model.Receipt) string {
	return s.Cfg.AppBaseURL + "/r/" + receiptRef(rec)
}

// receiptRef is what a receipt's public links carry.
func receiptRef(rec model.Receipt) string {
	if rec.LinkToken != "" {
		return rec.LinkToken
	}
	return rec.Number // only receipts from before link tokens
}

// receiptPrefixFor returns the restaurant's receipt prefix, assigning one the
// first time. It runs on its own connection, outside any transaction the
// caller is in: the payment transaction never writes the restaurant, so
// this can't conflict with it.
func (s *Service) receiptPrefixFor(rest *model.Restaurant) (string, error) {
	if rest.ReceiptPrefix != "" {
		return rest.ReceiptPrefix, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for i := 0; i < 8; i++ {
		p := randomCode(receiptPrefixLen)
		res, err := s.c("restaurants").UpdateOne(ctx,
			bson.M{"_id": rest.ID, "receiptPrefix": bson.M{"$exists": false}},
			bson.M{"$set": bson.M{"receiptPrefix": p}})
		if mongo.IsDuplicateKeyError(err) {
			continue // another restaurant has it; pick again
		}
		if err != nil {
			return "", err
		}
		if res.ModifiedCount == 0 {
			// Assigned meanwhile by another request: use theirs.
			var cur model.Restaurant
			if err := s.c("restaurants").FindOne(ctx, bson.M{"_id": rest.ID},
				options.FindOne().SetProjection(bson.M{"receiptPrefix": 1})).Decode(&cur); err != nil {
				return "", err
			}
			if cur.ReceiptPrefix == "" {
				return "", errors.New("receipt prefix: restaurant not found")
			}
			p = cur.ReceiptPrefix
		}
		rest.ReceiptPrefix = p
		s.invalidateRestaurant(ctx, rest.ID)
		return p, nil
	}
	return "", errors.New("receipt prefix: no free prefix after 8 tries")
}

// nextReceiptNumber issues the restaurant's next receipt number. The count
// continues the restaurant's existing sequence.
func (s *Service) nextReceiptNumber(ctx context.Context, rest *model.Restaurant) (string, error) {
	prefix, err := s.receiptPrefixFor(rest)
	if err != nil {
		return "", err
	}
	n, err := s.nextSeq(ctx, rest.ID, "NBL")
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s-%06d", prefix, n), nil
}

// findReceiptByRef finds a receipt from its public link: a link token, or the
// number for receipts issued before link tokens. Newer receipts can't be
// opened by number, so counting through numbers finds nothing.
func (s *Service) findReceiptByRef(ctx context.Context, ref string) (model.Receipt, error) {
	ref = strings.TrimSpace(ref)
	var rec model.Receipt
	if ref == "" || len(ref) > 64 {
		return rec, E(404, "We couldn't find that receipt.")
	}
	err := s.c("receipts").FindOne(ctx, bson.M{"linkToken": strings.ToLower(ref)}).Decode(&rec)
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = s.c("receipts").FindOne(ctx, bson.M{"number": ref, "legacyNumberLink": true}).Decode(&rec)
	}
	if errors.Is(err, mongo.ErrNoDocuments) {
		return rec, E(404, "We couldn't find that receipt.")
	}
	return rec, err
}

// BackfillReceiptRefs gives every receipt without a link token one, keeping
// its old number link working, and gives every restaurant a receipt prefix.
// It's safe to run on every start: it only touches records missing them.
func (s *Service) BackfillReceiptRefs(ctx context.Context) error {
	cur, err := s.c("receipts").Find(ctx, bson.M{"linkToken": bson.M{"$exists": false}},
		options.Find().SetProjection(bson.M{"_id": 1}))
	if err != nil {
		return err
	}
	receipts := 0
	for cur.Next(ctx) {
		var row struct {
			ID any `bson:"_id"`
		}
		if err := cur.Decode(&row); err != nil {
			cur.Close(ctx)
			return err
		}
		if _, err := s.c("receipts").UpdateOne(ctx, bson.M{"_id": row.ID, "linkToken": bson.M{"$exists": false}},
			bson.M{"$set": bson.M{"linkToken": newLinkToken(), "legacyNumberLink": true}}); err != nil {
			cur.Close(ctx)
			return err
		}
		receipts++
	}
	cur.Close(ctx)

	rc, err := s.c("restaurants").Find(ctx, bson.M{"receiptPrefix": bson.M{"$exists": false}})
	if err != nil {
		return err
	}
	var rests []model.Restaurant
	if err := rc.All(ctx, &rests); err != nil {
		return err
	}
	for i := range rests {
		if _, err := s.receiptPrefixFor(&rests[i]); err != nil {
			return err
		}
	}
	if receipts > 0 || len(rests) > 0 {
		log.Printf("receipts: added link tokens to %d receipts and prefixes to %d restaurants", receipts, len(rests))
	}
	return nil
}
