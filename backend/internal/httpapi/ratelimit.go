package httpapi

import (
	"context"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/nibbl-menu/nibbl/internal/cache"
)

// rateLimiter enforces a fixed-window limit per client IP backed by cache.Store.
// When Redis is configured, every API instance shares the same atomic counters;
// otherwise an in-memory store enforces the limit per process.
type rateLimiter struct {
	store  cache.Store
	mem    *cache.Memory // non-nil only when constructed via newRateLimiter for test clock injection
	scope  string
	limit  int
	window time.Duration
	now    func() time.Time
}

func newRateLimiter(limit int, per time.Duration) *rateLimiter {
	m := cache.NewMemory("rl")
	l := &rateLimiter{store: m, mem: m, scope: "default", limit: limit, window: per}
	return l
}

func newSharedRateLimiter(store cache.Store, scope string, limit int, per time.Duration) *rateLimiter {
	if store == nil {
		m := cache.NewMemory("rl")
		return &rateLimiter{store: m, mem: m, scope: scope, limit: limit, window: per}
	}
	return &rateLimiter{store: store, scope: scope, limit: limit, window: per}
}

// allow records one hit for key and reports whether it is within the limit, and
// if not, how long until the window resets.
func (l *rateLimiter) allow(key string) (bool, time.Duration) {
	return l.allowCtx(context.Background(), key)
}

func (l *rateLimiter) allowCtx(ctx context.Context, key string) (bool, time.Duration) {
	if l.mem != nil && l.now != nil {
		l.mem.Now = l.now
	}
	scoped := key
	if l.scope != "" {
		scoped = l.scope + ":" + key
	}
	ok, wait, _ := l.store.Allow(ctx, scoped, l.limit, l.window)
	return ok, wait
}

func clientIP(remoteAddr string) string {
	if host, _, err := net.SplitHostPort(remoteAddr); err == nil && host != "" {
		return host
	}
	return remoteAddr
}

// middleware keys on the client IP (chi's RealIP middleware already sets
// r.RemoteAddr from X-Forwarded-For / X-Real-IP when behind a proxy).
func (l *rateLimiter) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ok, wait := l.allowCtx(r.Context(), clientIP(r.RemoteAddr))
		if !ok {
			secs := int(wait.Seconds()) + 1
			if secs < 1 {
				secs = 1
			}
			w.Header().Set("Retry-After", strconv.Itoa(secs))
			w.Header().Set("X-RateLimit-Limit", strconv.Itoa(l.limit))
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "Too many tries. Wait a minute and try again."})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// writesOnly applies l to requests that change something, leaving reads free.
func writesOnly(l *rateLimiter) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		limited := l.middleware(next)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
				next.ServeHTTP(w, r)
			default:
				limited.ServeHTTP(w, r)
			}
		})
	}
}
