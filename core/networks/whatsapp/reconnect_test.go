package whatsapp

import (
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/harness/phone"
)

// After a reset the wait for its reconnect returns once whatsmeow has redialled on its own, over a new connection; an
// account disconnected on purpose does not reconnect, and the wait fails at once.
func TestTheWaitForAResetsReconnectEndsOnceItHasRedialled(t *testing.T) {
	for name, test := range map[string]struct {
		before func(*whatsmeow.Client)
		fails  bool
	}{
		"a reset redials":                   {before: func(client *whatsmeow.Client) { client.ResetConnection() }},
		"a disconnected account never does": {before: func(client *whatsmeow.Client) { client.Disconnect() }, fails: true},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				client := server.LinkDevice(user)
				if err := client.ConnectContext(t.Context()); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				test.before(client)
				account := &bridgev2.UserLogin{Client: &connector.WhatsAppClient{Client: client}}
				begin := time.Now()
				err := New().AwaitReconnect(account, probeDeadline)
				if took := time.Since(begin); (err != nil) != test.fails || took != 0 {
					t.Fatalf("the wait returned %v after %s; want failing %t at once", err, took, test.fails)
				}
				if err == nil && !client.IsConnected() {
					t.Error("the wait passed with no connection up")
				}
			})
		})
	}
}
