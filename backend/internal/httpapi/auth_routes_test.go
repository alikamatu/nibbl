package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nibbl-menu/nibbl/internal/config"
)

func TestAccountRoutesNeedSignIn(t *testing.T) {
	h := (&Server{Cfg: config.Config{JWTSecret: "test-secret"}}).Handler()
	for _, tc := range []struct{ method, path string }{
		{http.MethodGet, "/api/account"},
		{http.MethodPost, "/api/auth/verify/resend"},
		{http.MethodPatch, "/api/auth/email"},
		{http.MethodPost, "/api/auth/password"},
		{http.MethodPost, "/api/auth/logout-all"},
		{http.MethodPut, "/api/account/newsletter"},
		{http.MethodPost, "/api/staff/507f1f77bcf86cd799439011/resend-invite"},
		{http.MethodDelete, "/api/staff/507f1f77bcf86cd799439011/invite"},
		{http.MethodPost, "/api/staff/507f1f77bcf86cd799439011/reset-password"},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, nil))
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s: got %d, want 401", tc.method, tc.path, rec.Code)
		}
	}
	// A forged token signed with another secret is refused.
	req := httptest.NewRequest(http.MethodGet, "/api/account", nil)
	req.Header.Set("Authorization", "Bearer eyJhbGciOiJIUzI1NiJ9.eyJraW5kIjoic3RhZmYifQ.c2lnbmF0dXJl")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Errorf("forged token: got %d, want 401", rec.Code)
	}
}

func TestResendWebhookNeedsSignature(t *testing.T) {
	h := (&Server{Cfg: config.Config{JWTSecret: "test-secret", ResendWebhookSecret: "whsec_c2VjcmV0"}}).Handler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/webhooks/resend", strings.NewReader(`{"type":"email.complained"}`)))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unsigned webhook: got %d, want 401", rec.Code)
	}
}
