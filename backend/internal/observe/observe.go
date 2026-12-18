// Package observe sets up logging and error reporting. Logs are JSON in
// staging and production (one event per line, ready for any log store) and
// readable text in development. Errors go to Sentry when SENTRY_DSN is set.
package observe

import (
	"context"
	"log"
	"log/slog"
	"os"
	"time"

	"github.com/getsentry/sentry-go"
)

var sentryOn bool

// Setup configures logging and, with a DSN, Sentry. Logs from the standard
// log package flow through the same handler.
func Setup(env, dsn, release string) error {
	var h slog.Handler
	if env == "production" || env == "staging" {
		h = slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})
	} else {
		h = slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})
	}
	slog.SetDefault(slog.New(h).With("service", "nibbl-api", "env", env))
	log.SetFlags(0) // slog adds the time

	if dsn == "" {
		slog.Info("error reporting: off (set SENTRY_DSN to report errors to Sentry)")
		return nil
	}
	err := sentry.Init(sentry.ClientOptions{
		Dsn:         dsn,
		Environment: env,
		Release:     release,
		// Personal data stays out: no IPs, cookies or request bodies.
		SendDefaultPII:   false,
		AttachStacktrace: true,
		BeforeSend: func(ev *sentry.Event, _ *sentry.EventHint) *sentry.Event {
			if ev.Request != nil {
				ev.Request.Headers = nil
				ev.Request.Cookies = ""
				ev.Request.Data = ""
				ev.Request.QueryString = ""
			}
			return ev
		},
	})
	if err != nil {
		return err
	}
	sentryOn = true
	slog.Info("error reporting: sentry", "release", release)
	return nil
}

// Capture reports an unexpected error with searchable tags.
func Capture(ctx context.Context, err error, tags map[string]string) {
	if !sentryOn || err == nil {
		return
	}
	hub := sentry.GetHubFromContext(ctx)
	if hub == nil {
		hub = sentry.CurrentHub().Clone()
	}
	hub.WithScope(func(scope *sentry.Scope) {
		for k, v := range tags {
			scope.SetTag(k, v)
		}
		hub.CaptureException(err)
	})
}

// Recovered reports a panic.
func Recovered(ctx context.Context, v any, tags map[string]string) {
	if !sentryOn {
		return
	}
	hub := sentry.CurrentHub().Clone()
	hub.WithScope(func(scope *sentry.Scope) {
		for k, t := range tags {
			scope.SetTag(k, t)
		}
		hub.RecoverWithContext(ctx, v)
	})
}

// Flush waits for queued reports before the process exits.
func Flush(timeout time.Duration) {
	if sentryOn {
		sentry.Flush(timeout)
	}
}
