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

const (
	defaultMetaGraphURL = "https://graph.facebook.com"
	defaultMetaAPIVer   = "v21.0"
)

// WhatsAppTemplates holds the approved Meta Business Manager template names.
type WhatsAppTemplates struct {
	Language   string
	OTP        string
	OrderReady string
	Winback    string
	Campaign   string
	Receipt    string
}

// WhatsAppCloud delivers approved template messages via the Meta WhatsApp Cloud API.
type WhatsAppCloud struct {
	AccessToken    string
	PhoneNumberID  string
	APIVersion     string
	DefaultCountry string
	Templates      WhatsAppTemplates
	BaseURL        string
	HTTP           *http.Client
}

// NewWhatsAppCloud creates a Meta WhatsApp Cloud API provider.
func NewWhatsAppCloud(token, phoneNumberID, apiVersion, defaultCountry string, tpls WhatsAppTemplates) *WhatsAppCloud {
	if strings.TrimSpace(apiVersion) == "" {
		apiVersion = defaultMetaAPIVer
	}
	if strings.TrimSpace(defaultCountry) == "" {
		defaultCountry = "233"
	}
	if strings.TrimSpace(tpls.Language) == "" {
		tpls.Language = "en"
	}
	if strings.TrimSpace(tpls.OTP) == "" {
		tpls.OTP = "nibbl_login_code"
	}
	if strings.TrimSpace(tpls.OrderReady) == "" {
		tpls.OrderReady = "nibbl_order_ready"
	}
	if strings.TrimSpace(tpls.Winback) == "" {
		tpls.Winback = "nibbl_winback"
	}
	if strings.TrimSpace(tpls.Campaign) == "" {
		tpls.Campaign = "nibbl_campaign"
	}
	if strings.TrimSpace(tpls.Receipt) == "" {
		tpls.Receipt = "nibbl_receipt"
	}
	return &WhatsAppCloud{
		AccessToken:    strings.TrimSpace(token),
		PhoneNumberID:  strings.TrimSpace(phoneNumberID),
		APIVersion:     strings.TrimSpace(apiVersion),
		DefaultCountry: defaultCountry,
		Templates:      tpls,
		BaseURL:        defaultMetaGraphURL,
		HTTP:           &http.Client{Timeout: 15 * time.Second},
	}
}

func (w *WhatsAppCloud) Name() string { return "whatsapp_cloud" }

func (w *WhatsAppCloud) Send(ctx context.Context, _, to, body string) (string, error) {
	res, err := w.SendRich(ctx, Outbound{Channel: "whatsapp", To: to, Body: body})
	return res.ProviderRef, err
}

func (w *WhatsAppCloud) SendRich(ctx context.Context, msg Outbound) (SendResult, error) {
	if w == nil || w.AccessToken == "" || w.PhoneNumberID == "" {
		return SendResult{}, fmt.Errorf("whatsapp cloud api is not configured")
	}
	recipient := NormalizePhone(msg.To, w.DefaultCountry)
	if len(recipient) < 8 {
		return SendResult{}, fmt.Errorf("invalid WhatsApp phone number %q", msg.To)
	}
	payload := w.buildPayload(recipient, msg)
	raw, err := json.Marshal(payload)
	if err != nil {
		return SendResult{}, err
	}
	base := strings.TrimRight(w.BaseURL, "/")
	if base == "" {
		base = defaultMetaGraphURL
	}
	ver := strings.TrimSpace(w.APIVersion)
	if ver == "" {
		ver = defaultMetaAPIVer
	}
	endpoint := fmt.Sprintf("%s/%s/%s/messages", base, ver, w.PhoneNumberID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return SendResult{}, err
	}
	req.Header.Set("Authorization", "Bearer "+w.AccessToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	client := w.HTTP
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return SendResult{}, fmt.Errorf("whatsapp cloud request failed: %w", err)
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	var parsed struct {
		Messages []struct {
			ID string `json:"id"`
		} `json:"messages"`
		Error *struct {
			Message string `json:"message"`
			Code    int    `json:"code"`
		} `json:"error"`
	}
	_ = json.Unmarshal(respBytes, &parsed)

	if resp.StatusCode >= 300 || parsed.Error != nil {
		reason := http.StatusText(resp.StatusCode)
		if parsed.Error != nil && parsed.Error.Message != "" {
			reason = fmt.Sprintf("%s (code %d)", parsed.Error.Message, parsed.Error.Code)
		} else if s := strings.TrimSpace(string(respBytes)); s != "" {
			reason = s
		}
		return SendResult{}, fmt.Errorf("whatsapp cloud (%d): %s", resp.StatusCode, reason)
	}
	ref := ""
	if len(parsed.Messages) > 0 {
		ref = parsed.Messages[0].ID
	}
	if ref == "" {
		return SendResult{}, fmt.Errorf("whatsapp cloud did not return a message id")
	}
	return SendResult{
		Provider:    "whatsapp_cloud",
		ProviderRef: ref,
		Status:      "sent",
		Channel:     "whatsapp",
	}, nil
}

func (w *WhatsAppCloud) buildPayload(recipient string, msg Outbound) map[string]any {
	tpl := msg.Template
	if tpl == nil {
		// Map known message kinds to approved template defaults so business-initiated
		// messages always comply with Meta's 24-hour template policy.
		name := w.templateNameForKind(msg.Kind)
		if name != "" {
			tpl = &Template{
				Name:       name,
				Language:   w.Templates.Language,
				Parameters: []string{sanitizeTemplateParam(msg.Body)},
			}
		}
	}
	if tpl != nil && strings.TrimSpace(tpl.Name) != "" {
		lang := strings.TrimSpace(tpl.Language)
		if lang == "" {
			lang = w.Templates.Language
		}
		if lang == "" {
			lang = "en"
		}
		components := []map[string]any{}
		if len(tpl.Parameters) > 0 {
			params := make([]map[string]any, 0, len(tpl.Parameters))
			for _, p := range tpl.Parameters {
				params = append(params, map[string]any{
					"type": "text",
					"text": sanitizeTemplateParam(p),
				})
			}
			components = append(components, map[string]any{
				"type":       "body",
				"parameters": params,
			})
		}
		if strings.TrimSpace(tpl.ButtonCode) != "" {
			components = append(components, map[string]any{
				"type":     "button",
				"sub_type": "url",
				"index":    "0",
				"parameters": []map[string]any{
					{"type": "text", "text": strings.TrimSpace(tpl.ButtonCode)},
				},
			})
		}
		templateObj := map[string]any{
			"name":     strings.TrimSpace(tpl.Name),
			"language": map[string]string{"code": lang},
		}
		if len(components) > 0 {
			templateObj["components"] = components
		}
		return map[string]any{
			"messaging_product": "whatsapp",
			"recipient_type":    "individual",
			"to":                recipient,
			"type":              "template",
			"template":          templateObj,
		}
	}
	return map[string]any{
		"messaging_product": "whatsapp",
		"recipient_type":    "individual",
		"to":                recipient,
		"type":              "text",
		"text": map[string]any{
			"preview_url": false,
			"body":        msg.Body,
		},
	}
}

func (w *WhatsAppCloud) templateNameForKind(kind string) string {
	switch {
	case kind == "otp":
		return w.Templates.OTP
	case kind == "order_ready":
		return w.Templates.OrderReady
	case strings.HasPrefix(kind, "winback"):
		return w.Templates.Winback
	case kind == "campaign":
		return w.Templates.Campaign
	case kind == "receipt":
		return w.Templates.Receipt
	default:
		return ""
	}
}

// sanitizeTemplateParam strips newlines/tabs that Meta rejects inside template body parameters.
func sanitizeTemplateParam(s string) string {
	s = strings.ReplaceAll(s, "\r\n", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.ReplaceAll(s, "\t", " ")
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return "-"
	}
	// Meta caps template parameters around 1024 characters.
	r := []rune(s)
	if len(r) > 900 {
		return string(r[:899]) + "…"
	}
	return s
}

// VerifyMetaSignature validates Meta's X-Hub-Signature-256 header against the App Secret.
func VerifyMetaSignature(appSecret string, body []byte, sigHeader string) bool {
	appSecret = strings.TrimSpace(appSecret)
	if appSecret == "" {
		return false
	}
	sig := strings.TrimSpace(sigHeader)
	if !strings.HasPrefix(sig, "sha256=") {
		return false
	}
	sig = strings.TrimPrefix(sig, "sha256=")
	mac := hmac.New(sha256.New, []byte(appSecret))
	_, _ = mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(strings.ToLower(sig)), []byte(expected))
}

// WhatsAppStatusUpdate is one status event parsed from Meta's webhook payload.
type WhatsAppStatusUpdate struct {
	ID        string
	Status    string // "sent" | "delivered" | "read" | "failed"
	Recipient string
	Error     string
	Timestamp time.Time
}

// ParseWhatsAppWebhook extracts message status updates from Meta's Cloud API webhook body.
func ParseWhatsAppWebhook(body []byte) ([]WhatsAppStatusUpdate, error) {
	var payload struct {
		Entry []struct {
			Changes []struct {
				Field string `json:"field"`
				Value struct {
					Statuses []struct {
						ID          string `json:"id"`
						Status      string `json:"status"`
						Timestamp   string `json:"timestamp"`
						RecipientID string `json:"recipient_id"`
						Errors      []struct {
							Code      int    `json:"code"`
							Title     string `json:"title"`
							Message   string `json:"message"`
							ErrorData struct {
								Details string `json:"details"`
							} `json:"error_data"`
						} `json:"errors"`
					} `json:"statuses"`
				} `json:"value"`
			} `json:"changes"`
		} `json:"entry"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	var out []WhatsAppStatusUpdate
	for _, entry := range payload.Entry {
		for _, ch := range entry.Changes {
			for _, st := range ch.Value.Statuses {
				if st.ID == "" || st.Status == "" {
					continue
				}
				u := WhatsAppStatusUpdate{
					ID:        st.ID,
					Status:    strings.ToLower(strings.TrimSpace(st.Status)),
					Recipient: st.RecipientID,
				}
				if len(st.Errors) > 0 {
					e := st.Errors[0]
					msg := e.ErrorData.Details
					if msg == "" {
						msg = e.Message
					}
					if msg == "" {
						msg = e.Title
					}
					if e.Code != 0 {
						u.Error = fmt.Sprintf("WhatsApp %d: %s", e.Code, msg)
					} else {
						u.Error = msg
					}
				}
				out = append(out, u)
			}
		}
	}
	return out, nil
}
