package whatsapp

import (
	"context"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/harness/phone"
)

// probeDeadline is the lifecycle's bound on a probe (RFC §5.6), which the case gives it as its context's deadline.
const probeDeadline = 3 * time.Second

// The WhatsApp network's probe is a keepalive round trip to the server: it passes at once over a live connection,
// fails at once when the account is not connected, and on a half-open socket, which the fake keeps open and silent as a
// suspended app's socket is, it returns when its context ends, with no answer.
func TestTheProbeIsAKeepaliveRoundTrip(t *testing.T) {
	for name, test := range map[string]struct {
		before func(*phone.Server, *whatsmeow.Client)
		fails  bool
		took   time.Duration
	}{
		"a live connection answers at once": {before: func(*phone.Server, *whatsmeow.Client) {}},
		"an account that is not connected fails at once": {
			before: func(_ *phone.Server, client *whatsmeow.Client) { client.Disconnect() }, fails: true},
		"a half-open socket fails once the deadline passes": {
			before: func(server *phone.Server, _ *whatsmeow.Client) { server.Silence() },
			fails:  true, took: probeDeadline},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				// A probe starts with a linked account. Pairing would upload a first batch of prekeys for every case.
				client := server.LinkDevice(user)
				if err := client.ConnectContext(t.Context()); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				if !client.IsLoggedIn() {
					t.Fatal("the linked companion did not log in")
				}
				test.before(server, client)
				synctest.Wait()
				ctx, cancel := context.WithTimeout(t.Context(), probeDeadline)
				defer cancel()
				account := &bridgev2.UserLogin{Client: &connector.WhatsAppClient{Client: client}}
				begin := time.Now()
				err := New().Probe(ctx, account)
				if took := time.Since(begin); (err != nil) != test.fails || took != test.took {
					t.Errorf("the probe returned %v after %s; want failing %t after %s", err, took, test.fails,
						test.took)
				}
			})
		})
	}
}
