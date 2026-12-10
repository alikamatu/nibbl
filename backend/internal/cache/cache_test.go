package cache

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"
)

func TestMemoryRateLimitWindowAndReset(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	m := NewMemory("test")
	m.Now = func() time.Time { return now }
	ctx := context.Background()

	for i := 0; i < 3; i++ {
		ok, wait, err := m.Allow(ctx, "auth:1.2.3.4", 3, time.Minute)
		if err != nil || !ok || wait != 0 {
			t.Fatalf("hit %d: got ok=%v wait=%v err=%v", i+1, ok, wait, err)
		}
	}
	ok, wait, err := m.Allow(ctx, "auth:1.2.3.4", 3, time.Minute)
	if err != nil || ok || wait != time.Minute {
		t.Fatalf("4th hit: got ok=%v wait=%v err=%v", ok, wait, err)
	}
	// Separate scope/IP has its own counter.
	if ok, _, _ := m.Allow(ctx, "support:1.2.3.4", 3, time.Minute); !ok {
		t.Fatal("different scope should not share counter")
	}
	// Advance past window.
	now = now.Add(time.Minute)
	if ok, _, _ := m.Allow(ctx, "auth:1.2.3.4", 3, time.Minute); !ok {
		t.Fatal("hit after window should be allowed")
	}
}

func TestMemoryCacheTTLAndDelete(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	m := NewMemory("test")
	m.Now = func() time.Time { return now }
	ctx := context.Background()

	type sample struct {
		Name  string `json:"name"`
		Count int    `json:"count"`
	}
	SetJSON(ctx, m, "menu:r1", sample{Name: "Jollof", Count: 5}, 30*time.Second)

	got, ok := GetJSON[sample](ctx, m, "menu:r1")
	if !ok || got.Name != "Jollof" || got.Count != 5 {
		t.Fatalf("cache hit failed: got=%+v ok=%v", got, ok)
	}

	// Mutating returned raw bytes must not corrupt cached entry.
	raw, ok, err := m.Get(ctx, "menu:r1")
	if err != nil || !ok {
		t.Fatalf("raw get failed: ok=%v err=%v", ok, err)
	}
	raw[0] = 'X'
	got2, ok := GetJSON[sample](ctx, m, "menu:r1")
	if !ok || got2.Name != "Jollof" {
		t.Fatalf("cached bytes were mutated: %+v", got2)
	}

	// Expiry.
	now = now.Add(31 * time.Second)
	if _, ok := GetJSON[sample](ctx, m, "menu:r1"); ok {
		t.Fatal("expired entry should miss")
	}

	// Explicit delete.
	SetJSON(ctx, m, "menu:r2", sample{Name: "Waakye", Count: 2}, time.Minute)
	if err := m.Delete(ctx, "menu:r2"); err != nil {
		t.Fatal(err)
	}
	if _, ok := GetJSON[sample](ctx, m, "menu:r2"); ok {
		t.Fatal("deleted entry should miss")
	}
}

func TestMemoryConcurrency(t *testing.T) {
	m := NewMemory("race")
	ctx := context.Background()
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for j := 0; j < 50; j++ {
				_, _, _ = m.Allow(ctx, "auth:10.0.0.1", 100, time.Minute)
				SetJSON(ctx, m, "k", map[string]int{"id": id, "j": j}, time.Minute)
				_, _ = GetJSON[map[string]int](ctx, m, "k")
			}
		}(i)
	}
	wg.Wait()
}

func TestNewEmptyURLReturnsMemory(t *testing.T) {
	s, err := New(context.Background(), "", "")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if s.Driver() != "memory" {
		t.Fatalf("got driver %q, want memory", s.Driver())
	}
}

func TestNewInvalidRedisURLFails(t *testing.T) {
	if _, err := New(context.Background(), "not-a-valid-url://??", "nibbl"); err == nil {
		t.Fatal("expected invalid REDIS_URL to fail")
	}
}

// TestLiveRedisRoundTrip runs when REDIS_TEST_URL is set (e.g. redis://127.0.0.1:6379/15).
func TestLiveRedisRoundTrip(t *testing.T) {
	url := os.Getenv("REDIS_TEST_URL")
	if url == "" {
		t.Skip("set REDIS_TEST_URL to run live Redis test")
	}
	ctx := context.Background()
	s, err := New(ctx, url, "nibbl-test")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if s.Driver() != "redis" {
		t.Fatalf("got driver %q, want redis", s.Driver())
	}
	key := "rt:" + time.Now().Format("150405.000000")
	SetJSON(ctx, s, key, map[string]string{"ok": "yes"}, 30*time.Second)
	got, ok := GetJSON[map[string]string](ctx, s, key)
	if !ok || got["ok"] != "yes" {
		t.Fatalf("redis get failed: ok=%v got=%v", ok, got)
	}
	_ = s.Delete(ctx, key)

	rlKey := "rl:" + key
	for i := 0; i < 2; i++ {
		if ok, _, err := s.Allow(ctx, rlKey, 2, 10*time.Second); err != nil || !ok {
			t.Fatalf("redis hit %d: ok=%v err=%v", i+1, ok, err)
		}
	}
	if ok, wait, err := s.Allow(ctx, rlKey, 2, 10*time.Second); err != nil || ok || wait <= 0 {
		t.Fatalf("redis 3rd hit should block: ok=%v wait=%v err=%v", ok, wait, err)
	}
}
