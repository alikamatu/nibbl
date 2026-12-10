// Command emails sends every Nibbl email, with sample data, to a real inbox
// through Resend, so you can check them in Gmail, Outlook and Apple Mail.
//
//	RESEND_API_KEY=re_... go run ./cmd/emails -to you@example.com
//	go run ./cmd/emails -to you@example.com -only welcome,password_reset
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/messaging"
)

func main() {
	to := flag.String("to", "", "inbox to send the samples to")
	only := flag.String("only", "", "comma-separated kinds to send, e.g. welcome,password_reset (default: all)")
	flag.Parse()
	cfg := config.Load()
	if *to == "" || cfg.ResendAPIKey == "" {
		fmt.Fprintln(os.Stderr, "usage: RESEND_API_KEY=re_... go run ./cmd/emails -to you@example.com [-only kind,kind]")
		os.Exit(2)
	}
	want := map[string]bool{}
	for _, k := range strings.Split(*only, ",") {
		if k = strings.TrimSpace(k); k != "" {
			want[k] = true
		}
	}
	brand := messaging.Brand{
		AppURL:       cfg.AppBaseURL,
		AssetURL:     cfg.EmailAssetURL,
		LogoURL:      cfg.EmailLogoURL,
		LogoDarkURL:  cfg.EmailLogoDarkURL,
		SupportEmail: cfg.SupportEmail,
	}
	mailer := messaging.NewResend(cfg.ResendAPIKey, cfg.EmailFrom, "")
	ctx := context.Background()
	for _, m := range messaging.Samples(brand) {
		if len(want) > 0 && !want[m.Kind] {
			continue
		}
		m.Subject = "[Sample] " + m.Subject
		id, err := mailer.SendEmail(ctx, m.Email(brand, *to, fmt.Sprintf("sample-%s-%d", m.Kind, time.Now().UnixNano())))
		if err != nil {
			log.Fatalf("%s: %v", m.Kind, err)
		}
		fmt.Printf("sent %-18s %s\n", m.Kind, id)
	}
}
