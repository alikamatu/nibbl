package messaging

import "context"

// Provider delivers one message on a channel. The log provider is the default:
// the API records the message and does not call an external network.
// A live SMS, WhatsApp or email provider can replace it without changing callers.
type Provider interface {
	Name() string
	Send(ctx context.Context, channel, to, body string) (providerRef string, err error)
}

type LogProvider struct{}

func (LogProvider) Name() string { return "log" }

func (LogProvider) Send(_ context.Context, _, _, _ string) (string, error) {
	return "log", nil
}
