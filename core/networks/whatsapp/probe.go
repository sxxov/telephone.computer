package whatsapp

import (
	"context"
	"errors"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
)

// errNoClient is an account with no WhatsApp client to probe, as before the connector loads one.
var errNoClient = errors.New("whatsapp: the account has no client")

// probe proves an account's connection alive by WhatsApp's keepalive ping, the round trip whatsmeow's own loop makes
// (RFC §5.6): it fails at once when the account is not connected, and returns when the server answers or ctx ends,
// whichever comes first. The lifecycle bounds ctx by its probe deadline, so a half-open socket fails the probe then.
func probe(ctx context.Context, account *bridgev2.UserLogin) error {
	client, ok := account.Client.(*connector.WhatsAppClient)
	if !ok || client.Client == nil {
		return errNoClient
	}
	return client.Client.SendKeepAlive(ctx)
}
