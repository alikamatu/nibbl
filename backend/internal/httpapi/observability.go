package httpapi

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/nibbl-menu/nibbl/internal/observe"
	"go.mongodb.org/mongo-driver/mongo/readpref"
)

// statusWriter remembers the status, size and any error a handler reported.
type statusWriter struct {
	http.ResponseWriter
	status int
	bytes  int
	err    error
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	n, err := w.ResponseWriter.Write(b)
	w.bytes += n
	return n, err
}

// Hijack keeps WebSockets working through the wrapper.
func (w *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("hijack not supported")
	}
	return h.Hijack()
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// setErr lets fail() hand the real error to the request log.
func (w *statusWriter) setErr(err error) { w.err = err }

// reportError records an unexpected error on the response, if it can.
func reportError(w http.ResponseWriter, err error) {
	if sw, ok := w.(interface{ setErr(error) }); ok {
		sw.setErr(err)
		return
	}
	slog.Error("api error", "error", err)
}

// requestLog writes one line per request and reports server errors and
// panics. It logs the route pattern (e.g. /api/r/{number}), never the path
// itself, so tokens in links don't end up in logs.
func requestLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		defer func() {
			route := chi.RouteContext(r.Context()).RoutePattern()
			if route == "" {
				route = "unmatched"
			}
			tags := map[string]string{"route": route, "method": r.Method, "request_id": middleware.GetReqID(r.Context())}
			if rec := recover(); rec != nil {
				if rec == http.ErrAbortHandler {
					panic(rec)
				}
				slog.Error("panic", "route", route, "method", r.Method, "request_id", tags["request_id"],
					"panic", fmt.Sprint(rec), "stack", string(debug.Stack()))
				observe.Recovered(r.Context(), rec, tags)
				if sw.status == 0 {
					writeJSON(sw, 500, map[string]string{"error": "That didn't go through. Please try again."})
				}
			}
			if route == "/health" || route == "/ready" {
				return
			}
			status := sw.status
			if status == 0 {
				status = http.StatusOK
			}
			attrs := []any{
				"method", r.Method, "route", route, "status", status, "bytes", sw.bytes,
				"ms", time.Since(start).Milliseconds(), "request_id", tags["request_id"],
			}
			switch {
			case status >= 500:
				if sw.err != nil {
					attrs = append(attrs, "error", sw.err.Error())
					observe.Capture(r.Context(), sw.err, tags)
				}
				slog.Error("request", attrs...)
			case status >= 400:
				slog.Warn("request", attrs...)
			default:
				slog.Info("request", attrs...)
			}
		}()
		next.ServeHTTP(sw, r)
	})
}

// ready answers load balancers: 200 only when the database answers. Unlike
// /health (is the process up?), this says whether it can serve requests.
func (s *Server) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if s.Svc == nil || s.Svc.DB == nil {
		writeJSON(w, 503, map[string]string{"status": "starting"})
		return
	}
	if err := s.Svc.DB.Client().Ping(ctx, readpref.Primary()); err != nil {
		slog.Warn("ready: database unreachable", "error", err)
		writeJSON(w, 503, map[string]string{"status": "unavailable", "database": "unreachable"})
		return
	}
	writeJSON(w, 200, map[string]string{"status": "ready"})
}

// securityHeaders are sent on every API response. The API serves JSON and
// files, never pages, so nothing may frame it or guess content types.
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Cross-Origin-Resource-Policy", "cross-origin") // receipts and photos load on the web app's origin
		next.ServeHTTP(w, r)
	})
}
