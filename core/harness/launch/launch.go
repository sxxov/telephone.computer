// Package launch starts a core in a flow test as the app starts one at launch, with its network reaching the player of
// WhatsApp's servers (harness/phone). It is apart from harness/app because it imports the core, which the core's own packages'
// tests, importing harness/app, cannot.
package launch

import (
	"net/http"
	"testing"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/harness/phone"
)

// StartCore starts a core of network over data, with app.Host as its platform host and the network dialling server's
// fake in place of WhatsApp. Closing it is the caller's, since a case that restarts the core closes each one at its own
// time.
func StartCore(t testing.TB, network *bridge.Network, server *phone.Server, data string) *core.Core {
	return startCore(t, network, server, app.Host{}, nil, &corev1.StartRequest{DataDirectory: data})
}

// StartSignedInCore starts a core as StartCore does that also reaches our server, at backend.Server through transport,
// signed in with the session token the app's keychain holds. Its Start finds no core.sqlite, so it queues that token
// as an earlier install's, which the memory windows sign out once the app is in the foreground; the keychain still
// answers it after, so the session goes on.
func StartSignedInCore(t testing.TB, network *bridge.Network, server *phone.Server, data, token string,
	transport http.RoundTripper,
) *core.Core {
	return startCore(t, network, server, app.Host{Token: token}, transport,
		&corev1.StartRequest{DataDirectory: data, ServerUrl: backend.Server})
}

func startCore(t testing.TB, network *bridge.Network, server *phone.Server, host app.Host,
	transport http.RoundTripper, req *corev1.StartRequest,
) *core.Core {
	dial := server.MakeWebSettings()
	network.Dial = &dial
	c := core.New(host.Serve(), transport, network)
	if _, err := c.Services.Lifecycle.Start(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	return c
}
