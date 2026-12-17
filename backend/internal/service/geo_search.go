package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/geo"
	"github.com/nibbl-menu/nibbl/internal/model"
)

// Address search goes through the API, never straight from browsers: we
// cache answers, rate-limit callers and can switch provider without a release.

const placeCacheTTL = 7 * 24 * time.Hour

func errSearchOff() error {
	return E(503, "Address search isn't available right now. Use your current location, or type the address and a landmark.")
}

// SearchPlaces suggests addresses for q, nearest to bias first.
func (s *Service) SearchPlaces(ctx context.Context, q string, bias *model.GeoPoint) ([]geo.Place, error) {
	q = strings.Join(strings.Fields(q), " ")
	if utf8.RuneCountInString(q) < 3 {
		return []geo.Place{}, nil
	}
	if utf8.RuneCountInString(q) > 120 {
		return nil, E(400, "That's too long to search. Try a shorter address.")
	}
	if s.Geo == nil {
		return nil, errSearchOff()
	}
	opt := geo.SearchOptions{Country: s.Cfg.GeoCountry, Limit: 6}
	key := fmt.Sprintf("geo:s:%s:%s", s.Cfg.GeoCountry, strings.ToLower(q))
	if bias.Valid() {
		opt.Bias = &[2]float64{bias.Lat, bias.Lng}
		// Searches near the same place share answers (about 1 km apart).
		key += fmt.Sprintf(":%.2f,%.2f", bias.Lat, bias.Lng)
	}
	if hit, ok := cache.GetJSON[[]geo.Place](ctx, s.Cache, key); ok {
		return hit, nil
	}
	places, err := s.Geo.Search(ctx, q, opt)
	if err != nil {
		log.Printf("address search: %v", err)
		return nil, errSearchOff()
	}
	cache.SetJSON(ctx, s.Cache, key, places, placeCacheTTL)
	return places, nil
}

// ReversePlace names a point, for "use my current location" and for
// dropping a branch pin. The exact point is kept.
func (s *Service) ReversePlace(ctx context.Context, lat, lng float64) (geo.Place, error) {
	pt := &model.GeoPoint{Lat: lat, Lng: lng}
	if !pt.Valid() {
		return geo.Place{}, E(400, "That location doesn't look right. Try again.")
	}
	fallback := geo.Place{Label: "Pinned location", Name: "Pinned location", Lat: lat, Lng: lng}
	if s.Geo == nil {
		return fallback, nil
	}
	key := fmt.Sprintf("geo:r:%.4f,%.4f", lat, lng)
	if hit, ok := cache.GetJSON[geo.Place](ctx, s.Cache, key); ok {
		hit.Lat, hit.Lng = lat, lng
		return hit, nil
	}
	place, err := s.Geo.Reverse(ctx, lat, lng)
	if errors.Is(err, geo.ErrUnavailable) || err != nil {
		// Naming the place is a nicety: the point itself is what matters.
		return fallback, nil
	}
	cache.SetJSON(ctx, s.Cache, key, place, placeCacheTTL)
	return place, nil
}

// biasFor is where a restaurant's address searches should centre: its
// first branch with a location.
func biasFor(branches []model.Branch) *model.GeoPoint {
	for _, b := range branches {
		if b.Location.Valid() {
			return b.Location
		}
	}
	return nil
}
