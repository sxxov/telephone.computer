package whatsapp

import (
	"errors"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix/bridgev2"
)

// errNoClient is an account with no WhatsApp client, as before the connector loads one.
var errNoClient = errors.New("whatsapp: the account has no client")

// findClient returns the whatsmeow client of an account the lifecycle drives.
func findClient(account *bridgev2.UserLogin) (*whatsmeow.Client, error) {
	client, ok := account.Client.(*connector.WhatsAppClient)
	if !ok || client.Client == nil {
		return nil, errNoClient
	}
	return client.Client, nil
}
