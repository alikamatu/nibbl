package messaging

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

// Email is one transactional email.
type Email struct {
	To      string
	Subject string
	Text    string
	HTML    string
	ReplyTo string
	// IdempotencyKey stops a retried request from sending twice.
	IdempotencyKey string
	// Kind tags the email in Resend, e.g. verify_email, for delivery stats.
	Kind string
	// Headers are extra email headers.
	Headers map[string]string
	// Attachments are files sent with the email (Resend allows up to 40 MB in all).
	Attachments []Attachment
}

// Email renders m as a ready-to-send email to one address.
func (m Message) Email(b Brand, to, idempotencyKey string) Email {
	htmlBody, text := m.Render(b)
	headers := map[string]string{"X-Entity-Ref-ID": randomID()}
	if m.UnsubscribeURL != "" {
		headers["List-Unsubscribe"] = "<" + m.UnsubscribeURL + ">"
		headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
	}
	return Email{
		To: to, Subject: m.Subject, HTML: htmlBody, Text: text, ReplyTo: m.ReplyTo,
		IdempotencyKey: idempotencyKey, Kind: m.Kind, Attachments: m.Attachments,
		// A unique ID stops Gmail from folding similar emails into one thread,
		// so each security notice is seen on its own.
		Headers: headers,
	}
}

func randomID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// Mailer sends email and, when it can, keeps a newsletter list.
type Mailer interface {
	Name() string
	SendEmail(ctx context.Context, e Email) (id string, err error)
	// Subscribe adds or updates a contact on the newsletter list.
	// subscribed=false marks them unsubscribed rather than deleting them.
	Subscribe(ctx context.Context, email, firstName string, subscribed bool) error
}

// LogMailer sends nothing. It is the default in development, where the API
// returns links in its responses instead.
type LogMailer struct{}

func (LogMailer) Name() string { return "log" }

func (LogMailer) SendEmail(context.Context, Email) (string, error) { return "log", nil }

func (LogMailer) Subscribe(context.Context, string, string, bool) error { return nil }

// Resend delivers email through https://resend.com.
type Resend struct {
	APIKey     string
	From       string
	AudienceID string
	BaseURL    string
	Client     *http.Client
}

func NewResend(apiKey, from, audienceID string) *Resend {
	return &Resend{
		APIKey: apiKey, From: from, AudienceID: audienceID,
		BaseURL: "https://api.resend.com",
		Client:  &http.Client{Timeout: 10 * time.Second},
	}
}

func (r *Resend) Name() string { return "resend" }

func (r *Resend) SendEmail(ctx context.Context, e Email) (string, error) {
	body := map[string]any{
		"from": r.From, "to": []string{e.To}, "subject": e.Subject,
		"html": e.HTML, "text": e.Text,
	}
	if e.ReplyTo != "" {
		body["reply_to"] = e.ReplyTo
	}
	if len(e.Headers) > 0 {
		body["headers"] = e.Headers
	}
	if e.Kind != "" {
		body["tags"] = []map[string]string{{"name": "category", "value": e.Kind}}
	}
	if len(e.Attachments) > 0 {
		files := make([]map[string]string, 0, len(e.Attachments))
		for _, a := range e.Attachments {
			files = append(files, map[string]string{"filename": a.Filename, "content": base64.StdEncoding.EncodeToString(a.Content)})
		}
		body["attachments"] = files
	}
	var out struct {
		ID string `json:"id"`
	}
	headers := map[string]string{}
	if e.IdempotencyKey != "" {
		headers["Idempotency-Key"] = e.IdempotencyKey
	}
	// Retry rate limits, outages and network errors. The idempotency key
	// means a retry can never send the same email twice.
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			wait := time.Duration(attempt*attempt) * 500 * time.Millisecond
			var re *ResendError
			if errors.As(err, &re) && re.RetryAfter > 0 && re.RetryAfter <= 5*time.Second {
				wait = re.RetryAfter
			}
			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(wait):
			}
		}
		if err = r.call(ctx, http.MethodPost, "/emails", body, headers, &out); err == nil {
			return out.ID, nil
		}
		if !retryable(err) {
			break
		}
	}
	return "", err
}

func retryable(err error) bool {
	var re *ResendError
	if errors.As(err, &re) {
		return re.Status == http.StatusTooManyRequests || re.Status >= 500
	}
	return !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded)
}

func (r *Resend) Subscribe(ctx context.Context, email, firstName string, subscribed bool) error {
	if r.AudienceID == "" {
		return nil
	}
	body := map[string]any{"email": email, "first_name": firstName, "unsubscribed": !subscribed}
	err := r.call(ctx, http.MethodPost, "/audiences/"+r.AudienceID+"/contacts", body, nil, nil)
	var re *ResendError
	if errors.As(err, &re) && re.Status == http.StatusConflict {
		// Already on the list: update instead.
		return r.call(ctx, http.MethodPatch, "/audiences/"+r.AudienceID+"/contacts/"+url.PathEscape(email),
			map[string]any{"first_name": firstName, "unsubscribed": !subscribed}, nil, nil)
	}
	return err
}

// ResendError is a non-2xx answer from Resend.
type ResendError struct {
	Status     int
	Message    string
	RetryAfter time.Duration
}

func (e *ResendError) Error() string { return fmt.Sprintf("resend %d: %s", e.Status, e.Message) }

func (r *Resend) call(ctx context.Context, method, path string, body any, headers map[string]string, out any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, r.BaseURL+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+r.APIKey)
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := r.Client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if res.StatusCode >= 300 {
		var e struct {
			Message string `json:"message"`
		}
		_ = json.Unmarshal(raw, &e)
		if e.Message == "" {
			e.Message = http.StatusText(res.StatusCode)
		}
		re := &ResendError{Status: res.StatusCode, Message: e.Message}
		if secs, err := strconv.Atoi(res.Header.Get("Retry-After")); err == nil {
			re.RetryAfter = time.Duration(secs) * time.Second
		}
		return re
	}
	if out != nil {
		return json.Unmarshal(raw, out)
	}
	return nil
}
