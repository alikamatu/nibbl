package main

import (
	"context"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/db"
	"github.com/nibbl-menu/nibbl/internal/geo"
	"github.com/nibbl-menu/nibbl/internal/httpapi"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/observe"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/realtime"
	"github.com/nibbl-menu/nibbl/internal/service"
	"github.com/nibbl-menu/nibbl/internal/storage"
)

func main() {
	// "api healthcheck" lets a container check itself without curl.
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}
	cfg := config.Load()
	if err := observe.Setup(cfg.AppEnv, cfg.SentryDSN, cfg.Release); err != nil {
		fatal("observe", err)
	}
	defer observe.Flush(2 * time.Second)
	if err := cfg.Validate(); err != nil {
		fatal("refusing to start", err)
	}
	for _, w := range cfg.Warnings() {
		slog.Warn("config: " + w)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	client, err := db.Connect(ctx, cfg.MongoURI)
	if err != nil {
		fatal("mongo", err)
	}
	defer client.Disconnect(context.Background())
	database := client.Database(cfg.MongoDB)
	if err := db.EnsureIndexes(ctx, database); err != nil {
		fatal("indexes", err)
	}
	store, err := storage.New(cfg)
	if err != nil {
		fatal("storage", err)
	}
	if store.Driver() == "s3" {
		log.Printf("storage: s3 (bucket=%s, public=%t)", cfg.S3Bucket, cfg.S3PublicBase != "")
	} else {
		log.Printf("storage: local (%s)", cfg.StoragePath)
	}
	cacheStore, err := cache.New(ctx, cfg.RedisURL, cfg.RedisPrefix)
	if err != nil {
		fatal("cache", err)
	}
	defer cacheStore.Close()
	if cacheStore.Driver() == "redis" {
		log.Printf("cache & rate limits: redis (prefix=%s)", cfg.RedisPrefix)
	} else {
		log.Printf("cache & rate limits: in-memory (set REDIS_URL to share across API instances)")
	}
	hub := realtime.New()
	if cfg.EnableChangeStreams {
		realtime.Watch(ctx, database, hub)
		log.Printf("realtime: mongodb change streams")
	} else {
		log.Printf("realtime: in-process events")
	}
	sender := buildSender(cfg)
	svc := &service.Service{
		DB: database, Cache: cacheStore, Store: store, Hub: hub, Pay: pay.New(cfg),
		Sender: sender, Mailer: mailer(cfg), Cfg: cfg,
	}
	if u := cfg.GeocoderURL; u != "" && u != "off" {
		svc.Geo = geo.NewPhoton(u, "Nibbl/1.0 (restaurant ordering; "+cfg.APIPublicURL+")")
		log.Printf("address search: %s (country %s)", u, cfg.GeoCountry)
	} else {
		log.Printf("address search: off (set GEOCODER_URL to a Photon server)")
	}
	// Older receipts get link tokens and restaurants get receipt prefixes.
	// Only records missing them are touched, so this is quick after the first run.
	if err := svc.BackfillReceiptRefs(ctx); err != nil {
		fatal("receipts backfill", err)
	}
	go svc.RunJobs(ctx)
	srv := &http.Server{
		Addr:    cfg.Addr,
		Handler: (&httpapi.Server{Svc: svc, Cfg: cfg, Hub: hub, Cache: cacheStore}).Handler(),
		// No overall read/write timeout: WebSockets stay open. Headers must
		// arrive quickly, bodies are capped per route, idle keep-alives close.
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 16,
	}
	go func() {
		<-ctx.Done()
		// Finish requests in flight; most platforms allow 10s after SIGTERM.
		sh, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = srv.Shutdown(sh)
	}()
	log.Printf("nibbl api on %s (paystack %s)", cfg.Addr, svc.Pay.EffectiveMode())
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		fatal("server stopped", err)
	}
}

// fatal logs at error level, sends queued error reports, and exits.
func fatal(msg string, err error) {
	slog.Error(msg, "error", err)
	observe.Capture(context.Background(), err, map[string]string{"stage": "startup"})
	observe.Flush(2 * time.Second)
	os.Exit(1)
}

// mailer uses Resend when a key is set, and otherwise sends nothing.
func mailer(cfg config.Config) messaging.Mailer {
	if cfg.ResendAPIKey == "" {
		log.Printf("email: log only (set RESEND_API_KEY to deliver email)")
		return messaging.LogMailer{}
	}
	log.Printf("email: resend (from %s)", cfg.EmailFrom)
	return messaging.NewResend(cfg.ResendAPIKey, cfg.EmailFrom, cfg.ResendAudienceID)
}

// buildSender wires Arkesel SMS and Meta WhatsApp Cloud API when configured,
// with automatic WhatsApp -> SMS fallback. Unconfigured channels log locally.
func buildSender(cfg config.Config) messaging.Provider {
	if cfg.MessagingDriver == "log" && cfg.ArkeselAPIKey == "" && cfg.WhatsAppAccessToken == "" {
		log.Printf("messaging: log only (set ARKESEL_API_KEY and/or WHATSAPP_ACCESS_TOKEN for live delivery)")
		return messaging.NewRouter(nil, nil, cfg.ResendAPIKey != "")
	}
	var sms messaging.RichProvider
	if cfg.ArkeselAPIKey != "" {
		cb := ""
		if cfg.APIPublicURL != "" {
			cb = cfg.APIPublicURL + "/api/webhooks/arkesel"
			if cfg.ArkeselWebhookSecret != "" {
				cb += "?token=" + cfg.ArkeselWebhookSecret
			}
		}
		sms = messaging.NewArkesel(cfg.ArkeselAPIKey, cfg.ArkeselSenderID, cfg.ArkeselDefaultCountry, cb, cfg.ArkeselSandbox)
		log.Printf("sms: arkesel (sender=%s, sandbox=%t)", cfg.ArkeselSenderID, cfg.ArkeselSandbox)
	} else {
		log.Printf("sms: log only (set ARKESEL_API_KEY to deliver live SMS)")
	}
	var wa messaging.RichProvider
	if cfg.WhatsAppAccessToken != "" && cfg.WhatsAppPhoneNumberID != "" {
		wa = messaging.NewWhatsAppCloud(cfg.WhatsAppAccessToken, cfg.WhatsAppPhoneNumberID, cfg.WhatsAppAPIVersion, cfg.ArkeselDefaultCountry, messaging.WhatsAppTemplates{
			Language:   cfg.WhatsAppTemplateLang,
			OTP:        cfg.WhatsAppTplOTP,
			OrderReady: cfg.WhatsAppTplOrderReady,
			Winback:    cfg.WhatsAppTplWinback,
			Campaign:   cfg.WhatsAppTplCampaign,
			Receipt:    cfg.WhatsAppTplReceipt,
		})
		log.Printf("whatsapp: meta cloud api (%s, phone_id=%s)", cfg.WhatsAppAPIVersion, cfg.WhatsAppPhoneNumberID)
	} else {
		log.Printf("whatsapp: log only (set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID for Meta Cloud API)")
	}
	return messaging.NewRouter(sms, wa, cfg.ResendAPIKey != "")
}

// healthcheck asks the local API whether it's ready. Exit 0 means yes.
func healthcheck() int {
	addr := os.Getenv("API_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	if strings.HasPrefix(addr, ":") {
		addr = "127.0.0.1" + addr
	}
	c := &http.Client{Timeout: 3 * time.Second}
	res, err := c.Get("http://" + addr + "/ready")
	if err != nil {
		return 1
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
