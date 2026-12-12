package whatsapp

import (
	"context"

	"maunium.net/go/mautrix/bridgev2"
)

// probe proves an account's connection alive by WhatsApp's keepalive ping, the round trip whatsmeow's own loop makes
// (RFC §5.6): it fails at once when the account is not connected, and returns when the server answers or ctx ends,
// whichever comes first. The lifecycle bounds ctx by its probe deadline, so a half-open socket fails the probe then.
func probe(ctx context.Context, account *bridgev2.UserLogin) error {
	client, err := findClient(account)
	if err != nil {
		return err
	}
	return client.SendKeepAlive(ctx)
}
