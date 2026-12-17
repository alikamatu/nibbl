package geo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Place is an address or point of interest.
type Place struct {
	// Label is the full line shown to people, e.g. "Accra Mall, Spintex Road, Accra".
	Label string `json:"label"`
	Name  string `json:"name"`
	// Detail is the area under the name, e.g. "Spintex Road, Accra".
	Detail string  `json:"detail,omitempty"`
	Lat    float64 `json:"lat"`
	Lng    float64 `json:"lng"`
}

// SearchOptions narrows a search.
type SearchOptions struct {
	// Country is an ISO 3166 alpha-2 code; other countries are left out.
	Country string
	// Bias ranks places near this point first.
	Bias  *[2]float64 // lat, lng
	Limit int
}

// Searcher finds places. Photon is the default; others (self-hosted
// Photon, LocationIQ, Geoapify) can be added behind the same interface.
type Searcher interface {
	Search(ctx context.Context, q string, opt SearchOptions) ([]Place, error)
	Reverse(ctx context.Context, lat, lng float64) (Place, error)
}

// ErrUnavailable means the place service didn't answer.
var ErrUnavailable = errors.New("geo: place search unavailable")

// Photon searches OpenStreetMap with Photon (https://photon.komoot.io),
// which is built for search-as-you-type. Nominatim's public service forbids
// that use, so it isn't used here.
type Photon struct {
	BaseURL   string
	UserAgent string
	HTTP      *http.Client
}

// NewPhoton returns a Photon client for baseURL.
func NewPhoton(baseURL, userAgent string) *Photon {
	return &Photon{
		BaseURL:   strings.TrimRight(baseURL, "/"),
		UserAgent: userAgent,
		HTTP:      &http.Client{Timeout: 6 * time.Second},
	}
}

type photonResponse struct {
	Features []struct {
		Geometry struct {
			Coordinates []float64 `json:"coordinates"` // lng, lat
		} `json:"geometry"`
		Properties struct {
			Name        string `json:"name"`
			Street      string `json:"street"`
			HouseNumber string `json:"housenumber"`
			District    string `json:"district"`
			Locality    string `json:"locality"`
			City        string `json:"city"`
			County      string `json:"county"`
			State       string `json:"state"`
			CountryCode string `json:"countrycode"`
		} `json:"properties"`
	} `json:"features"`
}

// Search finds places matching q.
func (p *Photon) Search(ctx context.Context, q string, opt SearchOptions) ([]Place, error) {
	limit := opt.Limit
	if limit <= 0 || limit > 10 {
		limit = 6
	}
	v := url.Values{}
	v.Set("q", q)
	v.Set("lang", "en")
	// Ask for more than needed: other countries are filtered out below.
	v.Set("limit", strconv.Itoa(limit*3))
	if opt.Bias != nil {
		v.Set("lat", strconv.FormatFloat(opt.Bias[0], 'f', 5, 64))
		v.Set("lon", strconv.FormatFloat(opt.Bias[1], 'f', 5, 64))
	}
	var res photonResponse
	if err := p.get(ctx, "/api?"+v.Encode(), &res); err != nil {
		return nil, err
	}
	return p.places(res, opt.Country, limit), nil
}

// Reverse names the place at a point, for "use my current location".
func (p *Photon) Reverse(ctx context.Context, lat, lng float64) (Place, error) {
	v := url.Values{}
	v.Set("lat", strconv.FormatFloat(lat, 'f', 6, 64))
	v.Set("lon", strconv.FormatFloat(lng, 'f', 6, 64))
	v.Set("lang", "en")
	v.Set("limit", "1")
	var res photonResponse
	if err := p.get(ctx, "/reverse?"+v.Encode(), &res); err != nil {
		return Place{}, err
	}
	places := p.places(res, "", 1)
	if len(places) == 0 {
		return Place{Label: "Pinned location", Name: "Pinned location", Lat: lat, Lng: lng}, nil
	}
	// Keep the exact point the phone gave, not the nearest named place.
	places[0].Lat, places[0].Lng = lat, lng
	return places[0], nil
}

func (p *Photon) get(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.BaseURL+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", p.UserAgent)
	req.Header.Set("Accept", "application/json")
	res, err := p.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: status %d", ErrUnavailable, res.StatusCode)
	}
	return json.NewDecoder(http.MaxBytesReader(nil, res.Body, 1<<20)).Decode(out)
}

func (p *Photon) places(res photonResponse, country string, limit int) []Place {
	out := []Place{}
	seen := map[string]bool{}
	for _, f := range res.Features {
		pr := f.Properties
		if country != "" && !strings.EqualFold(pr.CountryCode, country) {
			continue
		}
		if len(f.Geometry.Coordinates) < 2 {
			continue
		}
		name := strings.TrimSpace(pr.Name)
		street := strings.TrimSpace(strings.TrimSpace(pr.HouseNumber + " " + pr.Street))
		if name == "" {
			name = street
			street = ""
		}
		if name == "" {
			name = firstOf(pr.Locality, pr.District, pr.City)
		}
		if name == "" {
			continue
		}
		var parts []string
		for _, part := range []string{street, pr.Locality, pr.District, pr.City, pr.State} {
			part = strings.TrimSpace(part)
			if part != "" && !strings.EqualFold(part, name) && !contains(parts, part) {
				parts = append(parts, part)
			}
		}
		if len(parts) > 3 {
			parts = parts[:3]
		}
		detail := strings.Join(parts, ", ")
		label := name
		if detail != "" {
			label += ", " + detail
		}
		if seen[strings.ToLower(label)] {
			continue
		}
		seen[strings.ToLower(label)] = true
		out = append(out, Place{Label: label, Name: name, Detail: detail, Lat: f.Geometry.Coordinates[1], Lng: f.Geometry.Coordinates[0]})
		if len(out) == limit {
			break
		}
	}
	return out
}

func firstOf(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if strings.EqualFold(x, v) {
			return true
		}
	}
	return false
}
