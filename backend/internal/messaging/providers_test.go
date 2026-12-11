package messaging

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

type rtFunc func(*http.Request) (*http.Response, error)

func (f rtFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func jsonHTTP(status int, payload any) *http.Response {
	b, _ := json.Marshal(payload)
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(bytes.NewReader(b)),
	}
}

func TestNormalizePhone(t *testing.T) {
	cases := []struct {
		raw, cc, want string
	}{
		{"024 123 4567", "233", "233241234567"},
		{"+233 24-123-4567", "233", "233241234567"},
		{"241234567", "233", "233241234567"},
		{"00233551234567", "233", "233551234567"},
		{"+2348012345678", "233", "2348012345678"},
		{"08012345678", "234", "2348012345678"},
	}
	for _, tc := range cases {
		if got := NormalizePhone(tc.raw, tc.cc); got != tc.want {
			t.Errorf("NormalizePhone(%q, %q) = %q, want %q", tc.raw, tc.cc, got, tc.want)
		}
	}
}

func TestArkeselSendAndWebhook(t *testing.T) {
	var seenKey string
	var seenBody map[string]any
	a := NewArkesel("ark_live_123", "OliveAndOakLong", "233", "https://api.nibbl.menu/api/webhooks/arkesel", true)
	a.HTTP = &http.Client{Transport: rtFunc(func(r *http.Request) (*http.Response, error) {
		seenKey = r.Header.Get("api-key")
		_ = json.NewDecoder(r.Body).Decode(&seenBody)
		return jsonHTTP(200, map[string]any{
			"status": "success",
			"data":   []map[string]any{{"id": "ark-msg-99", "recipient": "233241234567"}},
		}), nil
	})}

	res, err := a.SendRich(context.Background(), Outbound{
		Channel: "sms", To: "024 123 4567", Body: "Your code is 482910", Kind: "otp",
	})
	if err != nil {
		t.Fatal(err)
	}
	if seenKey != "ark_live_123" || seenBody["sender"] != "OliveAndOak" || seenBody["sandbox"] != true {
		t.Fatalf("unexpected arkesel request: key=%q body=%+v", seenKey, seenBody)
	}
	if res.Provider != "arkesel" || res.ProviderRef != "ark-msg-99" || res.Status != "sent" {
		t.Fatalf("unexpected arkesel result: %+v", res)
	}
	if NormalizeArkeselStatus("DELIVERED") != "delivered" || NormalizeArkeselStatus("REJECTED") != "failed" {
		t.Fatalf("status normalization failed")
	}
	if !VerifyArkeselWebhook("sec", []byte("body"), "", "sec") || VerifyArkeselWebhook("sec", []byte("body"), "", "wrong") {
		t.Fatalf("arkesel token verification failed")
	}
}

func TestWhatsAppCloudTemplateAndRouterFallback(t *testing.T) {
	var seenWA map[string]any
	var seenPath string
	wa := NewWhatsAppCloud("wa_tok_1", "100200300", "v21.0", "233", WhatsAppTemplates{})
	wa.HTTP = &http.Client{Transport: rtFunc(func(r *http.Request) (*http.Response, error) {
		seenPath = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&seenWA)
		if strings.Contains(seenWA["to"].(string), "999999") {
			return jsonHTTP(400, map[string]any{
				"error": map[string]any{"message": "Recipient not on WhatsApp", "code": 131026},
			}), nil
		}
		return jsonHTTP(200, map[string]any{
			"messages": []map[string]any{{"id": "wamid.abc123"}},
		}), nil
	})}

	sms := NewArkesel("ark_live_123", "Nibbl", "233", "", false)
	sms.HTTP = &http.Client{Transport: rtFunc(func(r *http.Request) (*http.Response, error) {
		return jsonHTTP(200, map[string]any{
			"status": "success",
			"data":   []map[string]any{{"id": "ark-fb-1", "recipient": "233249999999"}},
		}), nil
	})}

	router := NewRouter(sms, wa, true)

	// 1. WhatsApp template succeeds.
	okRes, err := router.SendRich(context.Background(), Outbound{
		Channel: "whatsapp",
		To:      "0241234567",
		Body:    "Your code is 123456",
		Kind:    "otp",
		Template: &Template{
			Name:       "nibbl_login_code",
			Language:   "en",
			Parameters: []string{"123456"},
			ButtonCode: "123456",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if seenPath != "/v21.0/100200300/messages" || seenWA["type"] != "template" || okRes.ProviderRef != "wamid.abc123" {
		t.Fatalf("unexpected wa send: path=%s body=%+v res=%+v", seenPath, seenWA, okRes)
	}

	// 2. WhatsApp fails -> automatic fallback to Arkesel SMS.
	fbRes, err := router.SendRich(context.Background(), Outbound{
		Channel: "whatsapp",
		To:      "0249999999",
		Body:    "Your order ORD-0001 is ready!",
		Kind:    "order_ready",
		Template: &Template{
			Name:       "nibbl_order_ready",
			Parameters: []string{"Ama", "ORD-0001", "Olive & Oak"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if fbRes.Channel != "sms" || fbRes.Provider != "arkesel" || fbRes.ProviderRef != "ark-fb-1" || fbRes.FallbackFrom != "whatsapp" || fbRes.FallbackError == "" {
		t.Fatalf("expected SMS fallback, got %+v", fbRes)
	}

	// 3. Meta webhook signature & status parsing.
	whBody := []byte(`{"object":"whatsapp_business_account","entry":[{"changes":[{"field":"messages","value":{"statuses":[{"id":"wamid.abc123","status":"delivered","recipient_id":"233241234567"}]}}]}]}`)
	mac := hmac.New(sha256.New, []byte("meta_secret"))
	mac.Write(whBody)
	sig := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	if !VerifyMetaSignature("meta_secret", whBody, sig) || VerifyMetaSignature("meta_secret", whBody, "sha256=bad") {
		t.Fatalf("meta webhook signature check failed")
	}
	updates, err := ParseWhatsAppWebhook(whBody)
	if err != nil || len(updates) != 1 || updates[0].ID != "wamid.abc123" || updates[0].Status != "delivered" {
		t.Fatalf("parse wa webhook failed: %+v %v", updates, err)
	}
}
