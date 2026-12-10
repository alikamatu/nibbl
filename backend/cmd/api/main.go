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
	svc := &service.Service{
		DB: database, Cache: cacheStore, Store: store, Hub: hub, Pay: pay.New(cfg),
		Sender: messaging.LogProvider{}, Mailer: mailer(cfg), Cfg: cfg,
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
	log.Printf("nibbl api on %s (paystack %s)", cfg.Addr, cfg.PaystackMode)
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
