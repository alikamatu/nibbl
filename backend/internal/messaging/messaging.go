package messaging

import "context"

// Template identifies an approved Meta WhatsApp Cloud API message template
// and its ordered body parameters.
type Template struct {
	Name       string
	Language   string
	Parameters []string
	// ButtonCode populates an Authentication template's copy-code URL/OTP button.
	ButtonCode string
}

// Outbound is a single phone message to be delivered over SMS or WhatsApp.
type Outbound struct {
	Channel  string // "sms" | "whatsapp"
	To       string
	Body     string
	Kind     string // "otp" | "order_ready" | "winback.day1" | "campaign" | "receipt"
	Template *Template
}

// SendResult captures which provider and channel actually accepted a message.
type SendResult struct {
	Provider      string // "arkesel" | "whatsapp_cloud" | "log"
	ProviderRef   string
	Status        string // "sent" | "logged"
	Channel       string // actual channel delivered on ("sms" or "whatsapp")
	FallbackFrom  string // non-empty when WhatsApp failed and SMS delivered instead
	FallbackError string
}

// Provider delivers one message on a channel. The log provider is the default:
// the API records the message and does not call an external network.
type Provider interface {
	Name() string
	Send(ctx context.Context, channel, to, body string) (providerRef string, err error)
}

// RichProvider supports structured templates, provider metadata, and fallback.
type RichProvider interface {
	Provider
	SendRich(ctx context.Context, msg Outbound) (SendResult, error)
}

// ProviderStatus reports the active driver configured for each messaging channel.
type ProviderStatus struct {
	SMS      string `json:"sms"`
	WhatsApp string `json:"whatsapp"`
	Email    string `json:"email"`
}

// StatusReporter can report which live providers are currently wired.
type StatusReporter interface {
	ChannelStatus() ProviderStatus
}

type LogProvider struct{}

func (LogProvider) Name() string { return "log" }

func (LogProvider) Send(_ context.Context, _, _, _ string) (string, error) {
	return "log", nil
}

func (LogProvider) SendRich(_ context.Context, msg Outbound) (SendResult, error) {
	ch := msg.Channel
	if ch == "" {
		ch = "sms"
	}
	return SendResult{
		Provider:    "log",
		ProviderRef: "log",
		Status:      "logged",
		Channel:     ch,
	}, nil
}

func (LogProvider) ChannelStatus() ProviderStatus {
	return ProviderStatus{SMS: "log", WhatsApp: "log"}
}
