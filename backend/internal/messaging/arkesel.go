package messaging

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const defaultArkeselBaseURL = "https://sms.arkesel.com"

// Arkesel sends SMS messages via the Arkesel SMS API v2 for Ghana and Africa.
type Arkesel struct {
	APIKey         string
	SenderID       string
	DefaultCountry string
	CallbackURL    string
	Sandbox        bool
	BaseURL        string
	HTTP           *http.Client
}

// NewArkesel creates a live Arkesel v2 SMS provider.
func NewArkesel(apiKey, senderID, defaultCountry, callbackURL string, sandbox bool) *Arkesel {
	senderID = cleanSenderID(senderID)
	if defaultCountry == "" {
		defaultCountry = "233"
	}
	return &Arkesel{
		APIKey:         strings.TrimSpace(apiKey),
		SenderID:       senderID,
		DefaultCountry: defaultCountry,
		CallbackURL:    strings.TrimSpace(callbackURL),
		Sandbox:        sandbox,
		BaseURL:        defaultArkeselBaseURL,
		HTTP:           &http.Client{Timeout: 15 * time.Second},
	}
}

func cleanSenderID(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "Nibbl"
	}
	// Ghana NCA & Arkesel restrict alphanumeric Sender IDs to 11 characters.
	r := []rune(s)
	if len(r) > 11 {
		return string(r[:11])
	}
	return s
}

func (a *Arkesel) Name() string { return "arkesel" }

func (a *Arkesel) Send(ctx context.Context, _, to, body string) (string, error) {
	res, err := a.SendRich(ctx, Outbound{Channel: "sms", To: to, Body: body})
	return res.ProviderRef, err
}

func (a *Arkesel) SendRich(ctx context.Context, msg Outbound) (SendResult, error) {
	if a == nil || a.APIKey == "" {
		return SendResult{}, fmt.Errorf("arkesel api key is not configured")
	}
	recipient := NormalizePhone(msg.To, a.DefaultCountry)
	if len(recipient) < 8 {
		return SendResult{}, fmt.Errorf("invalid SMS phone number %q", msg.To)
	}
	body := strings.TrimSpace(msg.Body)
	if body == "" {
		return SendResult{}, fmt.Errorf("SMS message body is empty")
	}
	payload := map[string]any{
		"sender":     cleanSenderID(a.SenderID),
		"message":    body,
		"recipients": []string{recipient},
	}
	if a.Sandbox {
		payload["sandbox"] = true
	}
	if a.CallbackURL != "" && strings.HasPrefix(a.CallbackURL, "https://") {
		payload["callback_url"] = a.CallbackURL
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return SendResult{}, err
	}
	base := strings.TrimRight(a.BaseURL, "/")
	if base == "" {
		base = defaultArkeselBaseURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v2/sms/send", bytes.NewReader(raw))
	if err != nil {
		return SendResult{}, err
	}
	req.Header.Set("api-key", a.APIKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	client := a.HTTP
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return SendResult{}, fmt.Errorf("arkesel request failed: %w", err)
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	var parsed struct {
		Status  string `json:"status"`
		Message string `json:"message"`
		Data    []struct {
			ID        string `json:"id"`
			Recipient string `json:"recipient"`
		} `json:"data"`
	}
	_ = json.Unmarshal(respBytes, &parsed)

	if resp.StatusCode >= 300 || (parsed.Status != "" && !strings.EqualFold(parsed.Status, "success")) {
		reason := strings.TrimSpace(parsed.Message)
		if reason == "" {
			reason = strings.TrimSpace(string(respBytes))
		}
		if reason == "" {
			reason = http.StatusText(resp.StatusCode)
		}
		return SendResult{}, fmt.Errorf("arkesel (%d): %s", resp.StatusCode, reason)
	}
	ref := ""
	if len(parsed.Data) > 0 && parsed.Data[0].ID != "" {
		ref = parsed.Data[0].ID
	}
	if ref == "" {
		ref = fmt.Sprintf("arkesel_%d", time.Now().UTC().UnixNano())
	}
	return SendResult{
		Provider:    "arkesel",
		ProviderRef: ref,
		Status:      "sent",
		Channel:     "sms",
	}, nil
}

// VerifyArkeselWebhook checks an Arkesel webhook callback using either an
// HMAC-SHA256 signature header or a shared secret token (header or query).
func VerifyArkeselWebhook(secret string, body []byte, sigHeader, token string) bool {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return true
	}
	if token != "" && hmac.Equal([]byte(token), []byte(secret)) {
		return true
	}
	sig := strings.TrimSpace(sigHeader)
	sig = strings.TrimPrefix(sig, "sha256=")
	if sig == "" {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(strings.ToLower(sig)), []byte(expected))
}

// NormalizeArkeselStatus maps Arkesel delivery status strings to Nibbl statuses.
func NormalizeArkeselStatus(raw string) string {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "DELIVERED", "DELIVRD", "SUCCESS":
		return "delivered"
	case "FAILED", "UNDELIVERED", "UNDELIV", "REJECTED", "EXPIRED", "DND":
		return "failed"
	case "SUBMITTED", "SENT", "QUEUED", "PENDING", "ACCEPTED":
		return "sent"
	default:
		return ""
	}
}
