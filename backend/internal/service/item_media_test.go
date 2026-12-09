package service

import (
	"testing"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestPriceLineFlavorPhotoAndSoldOut(t *testing.T) {
	s := &Service{}
	item := model.Item{
		ID:       primitive.NewObjectID(),
		Name:     "Grilled Wings",
		Price:    4500,
		Active:   true,
		PhotoURL: "https://cdn.nibbl.menu/wings-default.webp",
		Photos: []model.ItemPhoto{
			{ID: "p1", URL: "https://cdn.nibbl.menu/wings-default.webp"},
			{ID: "p2", URL: "https://cdn.nibbl.menu/wings-angle.webp"},
		},
		Modifiers: []model.ModGroup{
			{
				ID:       "g-flavor",
				Name:     "Flavor",
				Required: true,
				Max:      1,
				Options: []model.ModOption{
					{ID: "opt-bbq", Name: "Smoky BBQ", Price: 0, PhotoURL: "https://cdn.nibbl.menu/wings-bbq.webp"},
					{ID: "opt-plain", Name: "Original", Price: 0},
					{ID: "opt-mango", Name: "Mango Habanero", Price: 500, SoldOut: true},
				},
			},
		},
	}

	// Selecting a flavor with its own photo attaches the flavor photo to the cart line.
	ln, err := s.priceLine(item, 2, []ModPick{{GroupID: "g-flavor", OptionID: "opt-bbq"}}, "")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ln.PhotoURL != "https://cdn.nibbl.menu/wings-bbq.webp" {
		t.Fatalf("expected flavor photo on line, got %q", ln.PhotoURL)
	}
	if ln.LineTotal != 9000 {
		t.Fatalf("expected 9000, got %d", ln.LineTotal)
	}

	// Selecting a flavor without its own photo falls back to the item's primary photo.
	ln2, err := s.priceLine(item, 1, []ModPick{{GroupID: "g-flavor", OptionID: "opt-plain"}}, "")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ln2.PhotoURL != "https://cdn.nibbl.menu/wings-default.webp" {
		t.Fatalf("expected item primary photo fallback, got %q", ln2.PhotoURL)
	}

	// Selecting a sold-out flavor must be refused with 409.
	if _, err := s.priceLine(item, 1, []ModPick{{GroupID: "g-flavor", OptionID: "opt-mango"}}, ""); err == nil {
		t.Fatal("sold-out flavor should be rejected")
	}
}

func TestItemNormalizeSyncsPhotos(t *testing.T) {
	legacy := model.Item{PhotoURL: "/menu/jollof.jpg"}
	legacy.Normalize()
	if len(legacy.Photos) != 1 || legacy.Photos[0].URL != "/menu/jollof.jpg" {
		t.Fatalf("legacy item should populate Photos[0]: %+v", legacy.Photos)
	}

	gallery := model.Item{
		Photos: []model.ItemPhoto{
			{ID: "a", URL: "https://cdn.nibbl.menu/a.webp", Key: "items/a.webp"},
			{ID: "b", URL: "https://cdn.nibbl.menu/b.webp", Key: "items/b.webp"},
		},
	}
	gallery.Normalize()
	if gallery.PhotoURL != "https://cdn.nibbl.menu/a.webp" || gallery.PhotoKey != "items/a.webp" {
		t.Fatalf("gallery item should sync PhotoURL/PhotoKey to Photos[0]: %+v", gallery)
	}
}
