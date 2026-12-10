package messaging

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

var testBrand = Brand{AppURL: "https://nibbl.test", SupportEmail: "support@nibbl.test"}

func TestEveryEmailRenders(t *testing.T) {
	for _, m := range Samples(testBrand) {
		h, txt := m.Render(testBrand)
		for _, want := range []string{"<!DOCTYPE html>", "https://nibbl.test/brand/email/nibbl-logo.png", m.Preheader, "prefers-color-scheme:dark", "v:roundrect", "/privacy"} {
			if want == "v:roundrect" && (m.Kind == "support_received" || m.Kind == "guest_otp") {
				continue // no CTA button
			}
			if !strings.Contains(h, esc(want)) && !strings.Contains(h, want) {
				t.Errorf("%s: HTML missing %q", m.Kind, want)
			}
		}
		if strings.Contains(h, `class="card"`) {
			t.Errorf("%s: cardless template should not render a card wrapper", m.Kind)
		}
		if len(h) > 16*1024 {
			t.Errorf("%s: HTML payload too large (%d bytes); keep emails lean and optimized", m.Kind, len(h))
		}
		if m.Subject == "" || m.Preheader == "" || m.Kind == "" || m.Heading == "" {
			t.Errorf("%s: subject, preheader, kind and heading are all required", m.Kind)
		}
		if !strings.HasPrefix(txt, m.Heading+"\n") || strings.Contains(txt, "**") || strings.Contains(txt, "<") {
			t.Errorf("%s: plain text looks wrong:\n%s", m.Kind, txt)
		}
	}
}

func TestLogoFallbackAndSVGNormalization(t *testing.T) {
	// Local dev APP_BASE_URL must still emit public HTTPS logo URLs.
	localBrand := Brand{AppURL: "http://localhost:3000", SupportEmail: "support@nibbl.test"}
	m := localBrand.VerifyEmail(Person{Name: "Ama", Email: "ama@x.test"}, "Jollof", "http://localhost:3000/verify?t=1", false)
	h, _ := m.Render(localBrand)
	if !strings.Contains(h, DefaultEmailAssetURL+"/brand/email/nibbl-logo.png") {
		t.Errorf("local brand should fall back to public asset host for light logo")
	}
	if !strings.Contains(h, DefaultEmailAssetURL+"/brand/email/nibbl-logo-on-dark.png") {
		t.Errorf("local brand should fall back to public asset host for dark logo")
	}

	// An SVG logo URL (blocked by Gmail/Outlook) auto-maps to the matching raster PNGs on that same host.
	svgBrand := Brand{
		AppURL:  "http://localhost:3000",
		LogoURL: "https://nibbl-indol.vercel.app/brand/nibbl-logo-horizontal-on-dark.svg",
	}
	sh, _ := m.Render(svgBrand)
	if strings.Contains(sh, ".svg") {
		t.Errorf("email HTML must never emit .svg logo URLs (blocked by Gmail/Outlook)")
	}
	for _, want := range []string{
		"https://nibbl-indol.vercel.app/brand/email/nibbl-logo.png",
		"https://nibbl-indol.vercel.app/brand/email/nibbl-logo-on-dark.png",
	} {
		if !strings.Contains(sh, want) {
			t.Errorf("expected SVG logo URL to normalize to %q", want)
		}
	}
}

func TestLinksAppearInPlainText(t *testing.T) {
	m := testBrand.PasswordReset(Person{Name: "Ama", Email: "ama@x.test"}, "https://nibbl.test/reset-password?token=t1&x=2", sampleOrigin)
	h, txt := m.Render(testBrand)
	if !strings.Contains(txt, "https://nibbl.test/reset-password?token=t1&x=2") {
		t.Error("the plain-text version needs the link")
	}
	if !strings.Contains(h, "token=t1&amp;x=2") {
		t.Error("the link should be escaped in HTML")
	}
	for _, want := range []string{"Chrome on macOS", "102.176.65.10", "Wed 9 Dec 2026, 22:58 UTC"} {
		if !strings.Contains(txt, want) {
			t.Errorf("reset email should show %q", want)
		}
	}
}

func TestUserTextIsEscaped(t *testing.T) {
	evil := Person{Name: `<script>alert(1)</script>`, Email: "x@y.test"}
	m := testBrand.SupportNotice(evil, "AAAAAA", `Topic <b>`, "**not bold** <img src=x onerror=alert(1)>", time.Now(), Origin{})
	h, _ := m.Render(testBrand)
	if strings.Contains(h, "<script>") || strings.Contains(h, "<img src=x") || strings.Contains(h, "<b>") {
		t.Fatal("user text must be escaped")
	}
}

func TestVenueBrandedEmail(t *testing.T) {
	owner := Person{Name: "Akosua Mensah", Email: "akosua@jollof.test"}
	m := testBrand.StaffInvite(
		Person{Name: "Kwame Boateng", Email: "kwame@jollof.test"},
		"Jollof Corner", "Waiter", "waiter", owner,
		"https://nibbl.test/invite?token=tok123",
		sampleOrigin.At.Add(7*24*time.Hour),
	)
	m.Venue = &Venue{
		Name:    "Jollof Corner",
		LogoURL: "/api/files/brand/logo.webp",
		Primary: "#FACC15", // bright yellow -> must pick dark text for WCAG readability
		Accent:  "#1E293B",
		Surface: "warm",
	}
	h, txt := m.Render(testBrand)
	for _, want := range []string{
		"https://nibbl.test/api/files/brand/logo.webp",
		"#FACC15",
		"color:#0B1F33;", // contrast-safe dark text on bright yellow CTA
		"#FBF8F3",        // warm cardless surface
		"Powered by",
		"The Jollof Corner team",
	} {
		if !strings.Contains(h, want) {
			t.Errorf("venue-branded HTML missing %q", want)
		}
	}
	if !strings.Contains(txt, "https://nibbl.test/invite?token=tok123") || !strings.Contains(txt, "The Jollof Corner team") {
		t.Errorf("plain text invite missing link or sign-off:\n%s", txt)
	}
}

func TestBrandedGuestEmailsAndUnsubscribeHeaders(t *testing.T) {
	venue := &Venue{
		Name:    "Olive & Oak",
		LogoURL: "/api/files/brand/olive.webp",
		Primary: "#2F6F4E",
		Accent:  "#1E2F23",
		Surface: "dark",
	}
	unsub := "https://nibbl.test/unsubscribe/u1"

	// Newsletter / campaign email carries restaurant branding + RFC 8058 unsubscribe headers.
	camp := testBrand.CampaignNewsletter(
		Person{Name: "Ama", Email: "ama@x.test"}, "Olive & Oak",
		"Friday Jazz Night", "Come join us at 7pm.\n\nFirst drink on the house.",
		"See menu", "https://oliveandoak.test", unsub,
	)
	camp.Venue = venue
	em := camp.Email(testBrand, "ama@x.test", "camp-1")
	for _, want := range []string{"#2F6F4E", "#0B0F17", "https://nibbl.test/api/files/brand/olive.webp", "Unsubscribe", "The Olive &amp; Oak team"} {
		if !strings.Contains(em.HTML, want) {
			t.Errorf("campaign HTML missing %q", want)
		}
	}
	if em.Headers["List-Unsubscribe"] != "<"+unsub+">" || em.Headers["List-Unsubscribe-Post"] == "" {
		t.Errorf("campaign missing List-Unsubscribe headers: %v", em.Headers)
	}

	// Guest OTP renders prominent monospace code with restaurant branding.
	otp := testBrand.GuestOTP("Olive & Oak", "654321")
	otp.Venue = venue
	otpHTML, otpTxt := otp.Render(testBrand)
	if !strings.Contains(otpHTML, "654321") || !strings.Contains(otpHTML, "https://nibbl.test/api/files/brand/olive.webp") {
		t.Errorf("guest OTP HTML missing code or venue logo")
	}
	if !strings.Contains(otpTxt, "654321") {
		t.Errorf("guest OTP plain text missing code:\n%s", otpTxt)
	}
}

func TestDevice(t *testing.T) {
	cases := map[string]string{
		sampleOrigin.UserAgent: "Chrome on macOS",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1": "Safari on iPhone",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0":                   "Edge on Windows",
		"Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36":  "Samsung Internet on Android",
		"curl/8.4.0": "A script",
		"":           "",
	}
	for ua, want := range cases {
		if got := Device(ua); got != want {
			t.Errorf("Device(%q) = %q, want %q", ua, got, want)
		}
	}
}

func TestResendRetriesSafely(t *testing.T) {
	var calls int32
	var keys []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&calls, 1)
		keys = append(keys, r.Header.Get("Idempotency-Key"))
		if r.Header.Get("Authorization") != "Bearer re_test" {
			t.Errorf("missing API key")
		}
		if n == 1 {
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"message":"slow down"}`)
			return
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["from"] != "Nibbl <hello@nibbl.test>" || body["reply_to"] != "support@nibbl.test" {
			t.Errorf("unexpected body: %v", body)
		}
		if tags, _ := body["tags"].([]any); len(tags) != 1 {
			t.Errorf("expected a category tag: %v", body["tags"])
		}
		if h, _ := body["headers"].(map[string]any); h["X-Entity-Ref-ID"] == "" {
			t.Errorf("expected X-Entity-Ref-ID header: %v", body["headers"])
		}
		_, _ = io.WriteString(w, `{"id":"email_123"}`)
	}))
	defer srv.Close()
	r := NewResend("re_test", "Nibbl <hello@nibbl.test>", "")
	r.BaseURL = srv.URL
	m := testBrand.Welcome(Person{Name: "Ama", Email: "ama@x.test"}, "Bay Leaf")
	id, err := r.SendEmail(context.Background(), m.Email(testBrand, "ama@x.test", "welcome-1"))
	if err != nil || id != "email_123" {
		t.Fatalf("send: %q %v", id, err)
	}
	if calls != 2 || keys[0] != "welcome-1" || keys[1] != "welcome-1" {
		t.Fatalf("expected one retry with the same idempotency key, got %d calls %v", calls, keys)
	}

	// A bad request isn't retried.
	calls = 0
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = io.WriteString(w, `{"message":"The from domain is not verified"}`)
	}))
	defer bad.Close()
	r.BaseURL = bad.URL
	if _, err := r.SendEmail(context.Background(), m.Email(testBrand, "ama@x.test", "welcome-2")); err == nil || calls != 1 || !strings.Contains(err.Error(), "not verified") {
		t.Fatalf("422 should fail once with Resend's message, got %d calls, %v", calls, err)
	}
}

func TestVerifyWebhook(t *testing.T) {
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("super-secret-key"))
	body := []byte(`{"type":"email.bounced","data":{"email_id":"e1","to":["a@b.test"]}}`)
	now := time.Unix(1_800_000_000, 0)
	sign := func(ts int64) http.Header {
		mac := hmac.New(sha256.New, []byte("super-secret-key"))
		mac.Write([]byte("msg_1." + strconv.FormatInt(ts, 10) + "."))
		mac.Write(body)
		h := http.Header{}
		h.Set("svix-id", "msg_1")
		h.Set("svix-timestamp", strconv.FormatInt(ts, 10))
		h.Set("svix-signature", "v1,bm9wZQ== v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		return h
	}
	if err := VerifyWebhook(secret, sign(now.Unix()), body, now); err != nil {
		t.Fatalf("valid signature refused: %v", err)
	}
	if VerifyWebhook(secret, sign(now.Unix()), append(body, ' '), now) == nil {
		t.Error("a changed body must be refused")
	}
	if VerifyWebhook(secret, sign(now.Add(-10*time.Minute).Unix()), body, now) == nil {
		t.Error("an old request must be refused")
	}
	if VerifyWebhook("", sign(now.Unix()), body, now) == nil {
		t.Error("no secret configured must refuse")
	}
}
