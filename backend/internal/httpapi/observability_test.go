package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/nibbl-menu/nibbl/internal/config"
)

func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return &buf
}

func TestRequestLogUsesRoutePatternsAndRecoversPanics(t *testing.T) {
	logs := captureLogs(t)
	r := chi.NewRouter()
	r.Use(requestLog)
	r.Get("/r/{token}", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, 200, map[string]string{"ok": "1"}) })
	r.Get("/boom", func(http.ResponseWriter, *http.Request) { panic("kaboom") })
	r.Get("/fail", func(w http.ResponseWriter, _ *http.Request) {
		(&Server{}).fail(w, errors.New("database on fire"))
	})

	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest("GET", "/r/secret-link-token", nil))
	if strings.Contains(logs.String(), "secret-link-token") || !strings.Contains(logs.String(), `"route":"/r/{token}"`) {
		t.Fatalf("logs must show the route, never the token: %s", logs)
	}

	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest("GET", "/boom", nil))
	var body map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if rec.Code != 500 || body["error"] == "" || !strings.Contains(logs.String(), "kaboom") {
		t.Fatalf("panic: %d %v", rec.Code, body)
	}

	logs.Reset()
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest("GET", "/fail", nil))
	if rec.Code != 500 || strings.Contains(rec.Body.String(), "fire") || !strings.Contains(logs.String(), "database on fire") {
		t.Fatalf("errors go to the log, not the client: %d %s | %s", rec.Code, rec.Body, logs)
	}
}

func TestHealthReadyAndHeaders(t *testing.T) {
	h := (&Server{Cfg: config.Config{AppEnv: "production"}}).Handler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/health", nil))
	if rec.Code != 200 || strings.Contains(rec.Body.String(), "paystack") {
		t.Fatalf("production health should be plain: %s", rec.Body)
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatal("security headers missing")
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/ready", nil))
	if rec.Code != 503 {
		t.Fatalf("not ready without a database: %d", rec.Code)
	}
}
