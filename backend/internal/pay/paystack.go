package pay

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/nibbl-menu/nibbl/internal/config"
)

// Client talks to Paystack. In mock mode Initialize is not called; the API
// completes payments locally and still verifies webhook signatures.
type Client struct {
	Secret   string
	Mode     string
	Currency string
	BaseURL  string
	HTTP     *http.Client
}

func New(cfg config.Config) *Client {
	return &Client{
		Secret:   cfg.PaystackSecret,
		Mode:     cfg.PaystackMode,
		Currency: cfg.PaystackCurrency,
		BaseURL:  "https://api.paystack.co",
		HTTP:     &http.Client{Timeout: 20 * time.Second},
	}
}

func (c *Client) Mock() bool {
	return c == nil || c.Mode != "live" || c.Secret == ""
}

type initResponse struct {
	Status  bool   `json:"status"`
	Message string `json:"message"`
	Data    struct {
		AuthorizationURL string `json:"authorization_url"`
		Reference        string `json:"reference"`
	} `json:"data"`
}

// Initialize starts a Paystack transaction for cards and mobile money.
// amount is in minor units, including any platform fee.
func (c *Client) Initialize(ctx context.Context, email string, amount int64, reference, callback string) (string, error) {
	if c.Mock() {
		return "", fmt.Errorf("paystack is in mock mode")
	}
	body := map[string]any{
		"email":        email,
		"amount":       amount,
		"reference":    reference,
		"callback_url": callback,
		"channels":     []string{"card", "mobile_money"},
	}
	if c.Currency != "" {
		body["currency"] = c.Currency
	}
	raw, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/transaction/initialize", bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+c.Secret)
	req.Header.Set("Content-Type", "application/json")
	res, err := c.HTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	var parsed initResponse
	if err := json.Unmarshal(b, &parsed); err != nil {
		return "", err
	}
	if res.StatusCode >= 300 || !parsed.Status || parsed.Data.AuthorizationURL == "" {
		msg := parsed.Message
		if msg == "" {
			msg = "Paystack did not start the payment."
		}
		return "", fmt.Errorf("%s", msg)
	}
	return parsed.Data.AuthorizationURL, nil
}

// VerifySignature checks the X-Paystack-Signature HMAC-SHA512 of the raw body.
func VerifySignature(secret string, body []byte, header string) bool {
	if secret == "" || header == "" {
		return false
	}
	mac := hmac.New(sha512.New, []byte(secret))
	_, _ = mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(expected), []byte(header))
}
