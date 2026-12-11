package service

import (
	"bytes"
	"context"
	"io"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pdf"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// listAll returns up to 500 documents, newest first unless opts say otherwise.
func listAll[T any](ctx context.Context, coll *mongo.Collection, filter bson.M, opts ...*options.FindOptions) ([]T, error) {
	all := append([]*options.FindOptions{options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(500)}, opts...)
	cur, err := coll.Find(ctx, filter, all...)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	out := []T{}
	for cur.Next(ctx) {
		var doc T
		if err := cur.Decode(&doc); err != nil {
			return nil, err
		}
		out = append(out, doc)
	}
	return out, cur.Err()
}

func bytesReader(b []byte) io.Reader { return bytes.NewReader(b) }

func renderReceipt(ctx context.Context, s *Service, rec model.Receipt) ([]byte, error) {
	return pdf.RenderReceipt(s.Cfg.FontDir, s.Cfg.BrandDir, rec, s.receiptLogo(ctx, rec))
}

// receiptLogo reads the restaurant logo saved with the receipt, if any.
// A missing or unreadable logo falls back to the Nibbl logo.
func (s *Service) receiptLogo(ctx context.Context, rec model.Receipt) []byte {
	if rec.LogoKey == "" || s.Store == nil {
		return nil
	}
	r, _, err := s.Store.Open(ctx, rec.LogoKey)
	if err != nil {
		return nil
	}
	defer r.Close()
	b, err := io.ReadAll(io.LimitReader(r, MaxBrandImage+1))
	if err != nil || len(b) > MaxBrandImage {
		return nil
	}
	return b
}

func (s *Service) deliver(ctx context.Context, msg model.Message) error {
	return s.deliverRich(ctx, msg, nil)
}
