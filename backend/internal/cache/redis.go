package cache

import (
	"context"
	"errors"
	"log"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
)

const redisOpTimeout = time.Second

// Atomic fixed-window counter: increments key, sets expiry on first hit (or heals
// a missing TTL), and returns {count, pttl_ms} in one round-trip.
var rateLimitScript = redis.NewScript(`
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`)

// Redis implements Store against a shared Redis/Valkey instance so multiple API
// servers enforce unified rate limits and share cached reads.
type Redis struct {
	client   *redis.Client
	prefix   string
	fallback *Memory
	lastWarn atomic.Int64 // unix seconds, to avoid flooding logs if Redis blips
}

// NewRedis wraps an existing go-redis client with prefix namespacing and
// fail-open local fallback for rate limiting.
func NewRedis(client *redis.Client, prefix string) *Redis {
	p := cleanPrefix(prefix)
	return &Redis{
		client:   client,
		prefix:   p,
		fallback: NewMemory(p),
	}
}

func (r *Redis) Driver() string { return "redis" }

func (r *Redis) Close() error {
	if r.client == nil {
		return nil
	}
	return r.client.Close()
}

func (r *Redis) fullKey(k string) string { return r.prefix + ":" + k }

func (r *Redis) opCtx(ctx context.Context) (context.Context, context.CancelFunc) {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithTimeout(ctx, redisOpTimeout)
}

func (r *Redis) warn(op string, err error) {
	now := time.Now().Unix()
	prev := r.lastWarn.Load()
	if now-prev >= 30 && r.lastWarn.CompareAndSwap(prev, now) {
		log.Printf("redis %s failed (falling back): %v", op, err)
	}
}

func (r *Redis) Allow(ctx context.Context, key string, limit int, window time.Duration) (bool, time.Duration, error) {
	if limit <= 0 || window <= 0 {
		return true, 0, nil
	}
	opCtx, cancel := r.opCtx(ctx)
	defer cancel()

	ms := window.Milliseconds()
	if ms < 1 {
		ms = 1
	}
	res, err := rateLimitScript.Run(opCtx, r.client, []string{r.fullKey("rl:" + key)}, ms).Int64Slice()
	if err != nil || len(res) < 2 {
		if err != nil {
			r.warn("rate limit", err)
		}
		// Degrade cleanly to in-process limiting so a Redis blip never breaks sign-in.
		return r.fallback.Allow(ctx, key, limit, window)
	}
	count := int(res[0])
	ttl := time.Duration(res[1]) * time.Millisecond
	if count > limit {
		if ttl < 0 {
			ttl = window
		}
		return false, ttl, nil
	}
	return true, 0, nil
}

func (r *Redis) Get(ctx context.Context, key string) ([]byte, bool, error) {
	opCtx, cancel := r.opCtx(ctx)
	defer cancel()

	b, err := r.client.Get(opCtx, r.fullKey(key)).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, false, nil
	}
	if err != nil {
		r.warn("get", err)
		return nil, false, err
	}
	return b, true, nil
}

func (r *Redis) Set(ctx context.Context, key string, val []byte, ttl time.Duration) error {
	if ttl <= 0 {
		return nil
	}
	opCtx, cancel := r.opCtx(ctx)
	defer cancel()

	if err := r.client.Set(opCtx, r.fullKey(key), val, ttl).Err(); err != nil {
		r.warn("set", err)
		return err
	}
	return nil
}

func (r *Redis) Delete(ctx context.Context, keys ...string) error {
	if len(keys) == 0 {
		return nil
	}
	opCtx, cancel := r.opCtx(ctx)
	defer cancel()

	full := make([]string, len(keys))
	for i, k := range keys {
		full[i] = r.fullKey(k)
	}
	if err := r.client.Del(opCtx, full...).Err(); err != nil {
		r.warn("del", err)
		return err
	}
	return nil
}
