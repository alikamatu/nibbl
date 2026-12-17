package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/db"
	"github.com/nibbl-menu/nibbl/internal/geo"
	"github.com/nibbl-menu/nibbl/internal/httpapi"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/realtime"
	"github.com/nibbl-menu/nibbl/internal/service"
	"github.com/nibbl-menu/nibbl/internal/storage"
)

func main() {
	cfg := config.Load()
	if err := cfg.Validate(); err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	client, err := db.Connect(ctx, cfg.MongoURI)
	if err != nil {
		log.Fatalf("mongo: %v", err)
	}
	defer client.Disconnect(context.Background())
	database := client.Database(cfg.MongoDB)
	if err := db.EnsureIndexes(ctx, database); err != nil {
		log.Fatalf("indexes: %v", err)
	}
	store, err := storage.New(cfg)
	if err != nil {
		log.Fatalf("storage: %v", err)
	}
	if store.Driver() == "s3" {
		log.Printf("storage: s3 (bucket=%s, public=%t)", cfg.S3Bucket, cfg.S3PublicBase != "")
	} else {
		log.Printf("storage: local (%s)", cfg.StoragePath)
	}
	cacheStore, err := cache.New(ctx, cfg.RedisURL, cfg.RedisPrefix)
	if err != nil {
		log.Fatalf("cache: %v", err)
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
		log.Fatalf("receipts backfill: %v", err)
	}
	go svc.RunJobs(ctx)
	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           (&httpapi.Server{Svc: svc, Cfg: cfg, Hub: hub, Cache: cacheStore}).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-ctx.Done()
		sh, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = srv.Shutdown(sh)
	}()
	log.Printf("nibbl api on %s (paystack %s)", cfg.Addr, svc.Pay.EffectiveMode())
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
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
