package messaging

import (
	"context"
	"fmt"
	"strings"
)

// Router dispatches SMS to Arkesel and WhatsApp to Meta Cloud API, falling back
// to SMS automatically whenever WhatsApp fails or is not configured.
type Router struct {
	SMS       RichProvider
	WhatsApp  RichProvider
	EmailName string
}

// NewRouter builds a Router from optional live SMS and WhatsApp providers.
// Any nil channel falls back cleanly to LogProvider unless WhatsApp can fall back to live SMS.
func NewRouter(sms, whatsapp RichProvider, emailLive bool) *Router {
	emailName := "log"
	if emailLive {
		emailName = "resend"
	}
	return &Router{
		SMS:       sms,
		WhatsApp:  whatsapp,
		EmailName: emailName,
	}
}

func (r *Router) Name() string {
	var parts []string
	if r.SMS != nil {
		parts = append(parts, "sms:"+r.SMS.Name())
	}
	if r.WhatsApp != nil {
		parts = append(parts, "whatsapp:"+r.WhatsApp.Name())
	}
	if len(parts) == 0 {
		return "log"
	}
	return strings.Join(parts, ",")
}

func (r *Router) ChannelStatus() ProviderStatus {
	st := ProviderStatus{
		SMS:      "log",
		WhatsApp: "log",
		Email:    r.EmailName,
	}
	if st.Email == "" {
		st.Email = "log"
	}
	if r != nil && r.SMS != nil {
		st.SMS = r.SMS.Name()
	}
	if r != nil && r.WhatsApp != nil {
		st.WhatsApp = r.WhatsApp.Name()
	}
	return st
}

// HasWhatsApp reports whether a live WhatsApp Cloud API provider is configured.
func (r *Router) HasWhatsApp() bool {
	return r != nil && r.WhatsApp != nil && r.WhatsApp.Name() != "log"
}

// HasSMS reports whether a live SMS provider (Arkesel) is configured.
func (r *Router) HasSMS() bool {
	return r != nil && r.SMS != nil && r.SMS.Name() != "log"
}

func (r *Router) Send(ctx context.Context, channel, to, body string) (string, error) {
	res, err := r.SendRich(ctx, Outbound{Channel: channel, To: to, Body: body})
	return res.ProviderRef, err
}

func (r *Router) SendRich(ctx context.Context, msg Outbound) (SendResult, error) {
	ch := strings.ToLower(strings.TrimSpace(msg.Channel))
	if ch == "" {
		ch = "sms"
	}
	msg.Channel = ch

	if ch == "whatsapp" {
		if r != nil && r.WhatsApp != nil {
			res, err := r.WhatsApp.SendRich(ctx, msg)
			if err == nil {
				return res, nil
			}
			// Automatic fallback to SMS when WhatsApp fails.
			if r.SMS != nil {
				smsMsg := msg
				smsMsg.Channel = "sms"
				smsMsg.Template = nil
				fb, fbErr := r.SMS.SendRich(ctx, smsMsg)
				if fbErr == nil {
					fb.FallbackFrom = "whatsapp"
					fb.FallbackError = err.Error()
					return fb, nil
				}
				return SendResult{
					Provider:      r.SMS.Name(),
					Channel:       "sms",
					FallbackFrom:  "whatsapp",
					FallbackError: err.Error(),
				}, fmt.Errorf("whatsapp failed (%v) and sms fallback failed (%v)", err, fbErr)
			}
			return SendResult{Provider: r.WhatsApp.Name(), Channel: "whatsapp"}, err
		}
		// WhatsApp not configured: if live SMS is configured, deliver via SMS fallback.
		if r != nil && r.SMS != nil {
			smsMsg := msg
			smsMsg.Channel = "sms"
			smsMsg.Template = nil
			fb, fbErr := r.SMS.SendRich(ctx, smsMsg)
			if fbErr == nil {
				fb.FallbackFrom = "whatsapp"
				fb.FallbackError = "WhatsApp Cloud API is not configured"
				return fb, nil
			}
			return SendResult{Provider: r.SMS.Name(), Channel: "sms", FallbackFrom: "whatsapp"}, fbErr
		}
		return LogProvider{}.SendRich(ctx, msg)
	}

	if r != nil && r.SMS != nil {
		return r.SMS.SendRich(ctx, msg)
	}
	return LogProvider{}.SendRich(ctx, msg)
}
