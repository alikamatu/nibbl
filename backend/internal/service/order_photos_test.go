package service

import (
	"testing"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestApplyOrderLinePhotosPrefersFlavorPhoto(t *testing.T) {
	itemID := primitive.NewObjectID()
	items := map[primitive.ObjectID]model.Item{
		itemID: {
			ID:       itemID,
			Name:     "Wings",
			PhotoURL: "/api/files/wings-cover.webp",
			Modifiers: []model.ModGroup{{
				ID:   "g1",
				Name: "Flavor",
				Options: []model.ModOption{
					{ID: "o1", Name: "Spicy", PhotoURL: "/api/files/wings-spicy.webp"},
					{ID: "o2", Name: "Plain"},
				},
			}},
		},
	}

	orders := []model.Order{{
		Lines: []model.OrderLine{
			{Name: "Wings (Spicy)", ItemID: itemID, Modifiers: []model.Modifier{{GroupID: "g1", OptionID: "o1"}}},
			{Name: "Wings (Plain)", ItemID: itemID, Modifiers: []model.Modifier{{GroupID: "g1", OptionID: "o2"}}},
			{Name: "Already Set", ItemID: itemID, PhotoURL: "/api/files/custom.webp"},
		},
	}}

	applyOrderLinePhotos(orders, items)

	if got := orders[0].Lines[0].PhotoURL; got != "/api/files/wings-spicy.webp" {
		t.Errorf("line 0 got %q, want flavor photo", got)
	}
	if got := orders[0].Lines[1].PhotoURL; got != "/api/files/wings-cover.webp" {
		t.Errorf("line 1 got %q, want cover photo fallback", got)
	}
	if got := orders[0].Lines[2].PhotoURL; got != "/api/files/custom.webp" {
		t.Errorf("line 2 got %q, should preserve existing photo", got)
	}
}
