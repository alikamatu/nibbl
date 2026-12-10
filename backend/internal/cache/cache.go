package cache

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

// Store provides shared rate limiting and key-value caching across API instances.
// When Redis is configured (REDIS_URL), all instances share counters and cached
// reads; otherwise an in-memory store keeps single-instance deploys zero-config.
type Store interface {
	// Driver reports "redis" or "memory".
	Driver() string
	// Allow records one hit for key within a fixed window and reports whether it
	// is within limit, plus how long until the window resets when refused.
	Allow(ctx context.Context, key string, limit int, window time.Duration) (allowed bool, retryAfter time.Duration, err error)
	// Get retrieves cached bytes for key. A cache miss returns (nil, false, nil).
	Get(ctx context.Context, key string) ([]byte, bool, error)
	// Set stores bytes under key for ttl.
	Set(ctx context.Context, key string, val []byte, ttl time.Duration) error
	// Delete removes one or more keys immediately.
	Delete(ctx context.Context, keys ...string) error
	// Close releases any underlying connections.
	Close() error
}

// New returns a Redis-backed Store when redisURL is set, or an in-memory Store
// when it is empty. prefix namespaces all keys (default "nibbl").
func New(ctx context.Context, redisURL, prefix string) (Store, error) {
	prefix = cleanPrefix(prefix)
	redisURL = strings.TrimSpace(redisURL)
	if redisURL == "" {
		return NewMemory(prefix), nil
	}
	opts, err := redis.ParseURL(redisURL)
	if err != nil {
		return nil, fmt.Errorf("parse REDIS_URL: %w", err)
	}
	if opts.DialTimeout == 0 {
		opts.DialTimeout = 3 * time.Second
	}
	if opts.ReadTimeout == 0 {
		opts.ReadTimeout = 750 * time.Millisecond
	}
	if opts.WriteTimeout == 0 {
		opts.WriteTimeout = 750 * time.Millisecond
	}
	client := redis.NewClient(opts)
	pingCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := client.Ping(pingCtx).Err(); err != nil {
		_ = client.Close()
		return nil, fmt.Errorf("connect redis: %w", err)
	}
	return NewRedis(client, prefix), nil
}

func cleanPrefix(p string) string {
	p = strings.Trim(strings.TrimSpace(p), ":")
	if p == "" {
		return "nibbl"
	}
	return p
}

// GetJSON reads and unmarshals a cached value into out. Returns false on miss or error.
func GetJSON[T any](ctx context.Context, s Store, key string) (T, bool) {
	var zero T
	if s == nil {
		return zero, false
	}
	b, ok, err := s.Get(ctx, key)
	if err != nil || !ok || len(b) == 0 {
		return zero, false
	}
	var out T
	if err := json.Unmarshal(b, &out); err != nil {
		return zero, false
	}
	return out, true
}

// SetJSON marshals val and stores it for ttl. Errors are ignored so caching never breaks writes.
func SetJSON(ctx context.Context, s Store, key string, val any, ttl time.Duration) {
	if s == nil || ttl <= 0 {
		return
	}
	b, err := json.Marshal(val)
	if err != nil {
		return
	}
	_ = s.Set(ctx, key, b, ttl)
}
