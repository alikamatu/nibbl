package main

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"time"

	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/db"
	"github.com/nibbl-menu/nibbl/internal/seed"
)

func main() {
	cfg := config.Load()
	if os.Getenv("SEED_ALLOW_REMOTE") != "true" {
		for _, host := range []string{"mongodb.net", "mongodb+srv"} {
			if contains(cfg.MongoURI, host) {
				log.Fatal("refusing to seed a remote MongoDB URI; set SEED_ALLOW_REMOTE=true to override")
			}
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	client, err := db.Connect(ctx, cfg.MongoURI)
	if err != nil {
		log.Fatal(err)
	}
	defer client.Disconnect(context.Background())
	database := client.Database(cfg.MongoDB)
	if err := db.EnsureIndexes(ctx, database); err != nil {
		log.Fatal(err)
	}
	summary, err := seed.Run(ctx, database, cfg)
	if err != nil {
		log.Fatal(err)
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	_ = enc.Encode(summary)
	if f, err := os.Create("seed-output.json"); err == nil {
		defer f.Close()
		e := json.NewEncoder(f)
		e.SetIndent("", "  ")
		_ = e.Encode(summary)
	}
}

func contains(s, part string) bool {
	return len(s) >= len(part) && (s == part || len(part) == 0 || (len(s) > 0 && (indexOf(s, part) >= 0)))
}

func indexOf(s, part string) int {
	for i := 0; i+len(part) <= len(s); i++ {
		if s[i:i+len(part)] == part {
			return i
		}
	}
	return -1
}
