package geo

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDistances(t *testing.T) {
	// Accra to Kumasi is about 200 km in a straight line.
	if d := StraightKm(5.6037, -0.1870, 6.6885, -1.6244); math.Abs(d-200) > 5 {
		t.Fatalf("Accra–Kumasi: %.1f km", d)
	}
	if d := StraightKm(5.6, -0.18, 5.6, -0.18); d != 0 {
		t.Fatalf("same point: %v", d)
	}
	// Road estimate applies the factor and rounds to 100 m.
	straight := StraightKm(5.6037, -0.1870, 5.6219, -0.1736)
	if r := RoadKm(5.6037, -0.1870, 5.6219, -0.1736, 1.3); math.Abs(r-math.Round(straight*1.3*10)/10) > 1e-9 {
		t.Fatalf("road km %v from %v", r, straight)
	}
	if r := RoadKm(5.6037, -0.1870, 5.6219, -0.1736, 0.5); r < straight-0.05 {
		t.Fatal("a factor under 1 must not shrink the distance")
	}
}

func TestPhotonSearchFiltersCountryAndBuildsLabels(t *testing.T) {
	var gotQuery string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotQuery = r.URL.RawQuery
		if ua := r.Header.Get("User-Agent"); !strings.HasPrefix(ua, "Nibbl") {
			t.Errorf("user agent: %q", ua)
		}
		_, _ = w.Write([]byte(`{"features":[
		 {"geometry":{"coordinates":[-0.1736,5.6219]},"properties":{"name":"Accra Mall","street":"Spintex Road","city":"Accra","countrycode":"GH"}},
		 {"geometry":{"coordinates":[3.38,6.45]},"properties":{"name":"Accra Street","city":"Lagos","countrycode":"NG"}},
		 {"geometry":{"coordinates":[-0.1736,5.6219]},"properties":{"name":"Accra Mall","street":"Spintex Road","city":"Accra","countrycode":"GH"}},
		 {"geometry":{"coordinates":[-0.15,5.63]},"properties":{"street":"Boundary Road","housenumber":"12","district":"East Legon","city":"Accra","countrycode":"GH"}}
		]}`))
	}))
	defer srv.Close()
	p := NewPhoton(srv.URL, "Nibbl/1.0")
	places, err := p.Search(context.Background(), "accra", SearchOptions{Country: "GH", Bias: &[2]float64{5.6, -0.18}, Limit: 5})
	if err != nil {
		t.Fatal(err)
	}
	if len(places) != 2 {
		t.Fatalf("want 2 Ghana places without duplicates, got %+v", places)
	}
	if places[0].Label != "Accra Mall, Spintex Road, Accra" || places[0].Lat != 5.6219 || places[0].Lng != -0.1736 {
		t.Fatalf("first: %+v", places[0])
	}
	if places[1].Name != "12 Boundary Road" || places[1].Detail != "East Legon, Accra" {
		t.Fatalf("street address: %+v", places[1])
	}
	if !strings.Contains(gotQuery, "lat=5.60000") || !strings.Contains(gotQuery, "lon=-0.18000") {
		t.Fatalf("bias not sent: %s", gotQuery)
	}
}

func TestPhotonDownIsUnavailable(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(502) }))
	defer srv.Close()
	_, err := NewPhoton(srv.URL, "Nibbl/1.0").Search(context.Background(), "x", SearchOptions{})
	if err == nil || !strings.Contains(err.Error(), "unavailable") {
		t.Fatalf("err: %v", err)
	}
}
