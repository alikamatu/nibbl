package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nibbl-menu/nibbl/internal/config"
)

func TestOnboardingRoutesRegisteredAndJSONErrors(t *testing.T) {
	srv := &Server{Cfg: config.Config{JWTSecret: "test-secret"}}
	h := srv.Handler()

	// All onboarding/profile routes must exist (401 without auth, never 404).
	cases := []struct {
		method string
		path   string
	}{
		{http.MethodPatch, "/api/profile"},
		{http.MethodPost, "/api/profile/logo"},
		{http.MethodPost, "/api/profile/cover"},
		{http.MethodDelete, "/api/profile/logo"},
		{http.MethodPut, "/api/onboarding/brand"},
		{http.MethodPut, "/api/onboarding/finish"},
		{http.MethodPost, "/api/tables"},
		{http.MethodPatch, "/api/tables/507f1f77bcf86cd799439011"},
		{http.MethodPost, "/api/tables/bulk"},
		{http.MethodPost, "/api/items/507f1f77bcf86cd799439011/photos"},
		{http.MethodDelete, "/api/items/507f1f77bcf86cd799439011/photos/abc"},
		{http.MethodPost, "/api/items/507f1f77bcf86cd799439011/photos/abc/primary"},
		{http.MethodPost, "/api/items/507f1f77bcf86cd799439011/modifiers/g1/options/o1/photo"},
		{http.MethodDelete, "/api/items/507f1f77bcf86cd799439011/modifiers/g1/options/o1/photo"},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(tc.method, tc.path, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s: got status %d, want 401 (route missing or misconfigured)", tc.method, tc.path, rec.Code)
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body["error"] == "" {
			t.Errorf("%s %s: expected JSON error body, got %q", tc.method, tc.path, rec.Body.String())
		}
	}

	// Unknown routes must return JSON 404 (never plain-text "404 page not found").
	req := httptest.NewRequest(http.MethodGet, "/api/does-not-exist", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown route: got %d, want 404", rec.Code)
	}
	var notFound map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &notFound); err != nil || notFound["error"] == "" {
		t.Fatalf("unknown route: expected JSON error body, got %q", rec.Body.String())
	}
}
