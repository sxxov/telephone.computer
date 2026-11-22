package whatsapp_test

import (
	"context"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/bridge"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/networks/whatsapp/whatsapptest"
)

// probeDeadline is the lifecycle's bound on a probe (RFC §5.6), which the case gives it as its context's deadline.
const probeDeadline = 3 * time.Second

// linked starts bridgev2 over the product's WhatsApp network and the fake, and links the account by pairing code,
// returning its login once connected.
func linked(t *testing.T, server *whatsapptest.Server) *bridgev2.UserLogin {
	phone := server.Phone(user)
	started := startBridge(t, server)
	u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := started.network.CreateLogin(t.Context(), u, connector.LoginFlowIDPhone)
	if err != nil {
		t.Fatal(err)
	}
	step := byCode(nil)(t, login, phone)
	if step.Type != bridgev2.LoginStepTypeComplete {
		t.Fatalf("the login ended with %+v; want it complete", step)
	}
	synctest.Wait()
	return step.CompleteParams.UserLogin
}

// The WhatsApp network's probe is a keepalive round trip to the server: it passes at once over a live connection,
// fails at once when the login is not connected, and on a half-open socket, which the fake keeps open and silent as a
// suspended app's socket is, it returns when its context ends, with no answer.
func TestTheProbeIsAKeepaliveRoundTrip(t *testing.T) {
	for name, test := range map[string]struct {
		before func(*whatsapptest.Server, *bridgev2.UserLogin)
		fails  bool
		took   time.Duration
	}{
		"a live connection answers at once": {before: func(*whatsapptest.Server, *bridgev2.UserLogin) {}},
		"a login that is not connected fails at once": {
			before: func(_ *whatsapptest.Server, ul *bridgev2.UserLogin) { ul.Client.Disconnect() }, fails: true},
		"a half-open socket fails once the deadline passes": {
			before: func(server *whatsapptest.Server, _ *bridgev2.UserLogin) { server.Silence() },
			fails:  true, took: probeDeadline},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := whatsapptest.New(t)
				ul := linked(t, server)
				test.before(server, ul)
				synctest.Wait()
				ctx, cancel := context.WithTimeout(t.Context(), probeDeadline)
				defer cancel()
				begin := time.Now()
				err := whatsapp.New().Probe(ctx, ul)
				if took := time.Since(begin); (err != nil) != test.fails || took != test.took {
					t.Errorf("the probe returned %v after %s; want failing %t after %s", err, took, test.fails,
						test.took)
				}
			})
		})
	}
}
