package whatsapp

import (
	"errors"
	"time"

	"maunium.net/go/mautrix/bridgev2"
)

// errNotReconnected is an account whose client did not connect again in time, or was disconnected on purpose and will
// not.
var errNotReconnected = errors.New("whatsapp: the account did not reconnect")

// awaitReconnect waits up to within for whatsmeow's own reconnect after a reset (Client.ResetConnection
// closes the socket at once and redials from another goroutine), through whatsmeow's wait for a connection. That wait
// returns on any open socket once the client has ever logged in, so it proves nothing alive; probe does that after.
func awaitReconnect(account *bridgev2.UserLogin, within time.Duration) error {
	client, err := findClient(account)
	if err != nil {
		return err
	}
	if !client.WaitForConnection(within) {
		return errNotReconnected
	}
	return nil
}
