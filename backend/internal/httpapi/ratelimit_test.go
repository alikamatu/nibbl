package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/cache"
)

func TestRateLimiterWindow(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	l := newRateLimiter(3, time.Minute)
	l.now = func() time.Time { return now }

	for i := 0; i < 3; i++ {
		if ok, _ := l.allow("1.2.3.4"); !ok {
			t.Fatalf("hit %d should be allowed", i+1)
		}
	}
	ok, wait := l.allow("1.2.3.4")
	if ok || wait <= 0 {
		t.Fatalf("4th hit should be refused with a wait, got ok=%v wait=%v", ok, wait)
	}
	if ok, _ := l.allow("5.6.7.8"); !ok {
		t.Fatal("another client should have its own window")
	}
	now = now.Add(time.Minute)
	if ok, _ := l.allow("1.2.3.4"); !ok {
		t.Fatal("a new window should allow the client again")
	}
}

func TestRateLimiterMiddleware(t *testing.T) {
	l := newRateLimiter(1, time.Minute)
	h := l.middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))

	req := httptest.NewRequest("POST", "/api/auth/login", nil)
	req.RemoteAddr = "9.9.9.9:43210"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 204 {
		t.Fatalf("first request: got %d", rec.Code)
	}
	// A second connection from the same IP with a different source port must still be limited.
	req2 := httptest.NewRequest("POST", "/api/auth/login", nil)
	req2.RemoteAddr = "9.9.9.9:54321"
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req2)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("second request: got %d, Retry-After %q", rec.Code, rec.Header().Get("Retry-After"))
	}
}

func TestRateLimiterSharedAcrossInstances(t *testing.T) {
	shared := cache.NewMemory("shared-test")
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })

	// Two independent API servers pointing at the same shared cache.Store.
	srvA := newSharedRateLimiter(shared, "auth", 2, time.Minute).middleware(okHandler)
	srvB := newSharedRateLimiter(shared, "auth", 2, time.Minute).middleware(okHandler)

	hit := func(h http.Handler) int {
		req := httptest.NewRequest("POST", "/api/auth/login", nil)
		req.RemoteAddr = "203.0.113.10:12345"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}

	if code := hit(srvA); code != 204 {
		t.Fatalf("server A hit 1: got %d, want 204", code)
	}
	if code := hit(srvB); code != 204 {
		t.Fatalf("server B hit 2: got %d, want 204", code)
	}
	// 3rd request hits server A and must be blocked because server B consumed the 2nd slot.
	if code := hit(srvA); code != http.StatusTooManyRequests {
		t.Fatalf("server A hit 3: got %d, want 429", code)
	}
}

func TestWritesOnlyLeavesReadsFree(t *testing.T) {
	l := newRateLimiter(1, time.Minute)
	h := writesOnly(l)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	call := func(method string) int {
		req := httptest.NewRequest(method, "/api/t/x/calls", nil)
		req.RemoteAddr = "1.2.3.4:5555"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	if call("POST") != 204 || call("POST") != 429 {
		t.Fatal("the second write in the window should be refused")
	}
	for i := 0; i < 5; i++ {
		if call("GET") != 204 {
			t.Fatal("reading the menu must never be rate-limited")
		}
	}
}
