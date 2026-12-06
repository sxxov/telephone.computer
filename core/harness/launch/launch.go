// Package launch starts a core in a flow test as the app starts one at launch, with its network reaching the fake
// WhatsApp (harness/phone). It is apart from harness/app because it imports the core, which the core's own packages'
// tests, importing harness/app, cannot.
package launch

import (
	"testing"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
)

// StartCore starts a core of network over data, with app.Host as its platform host and the network dialling server's
// fake in place of WhatsApp. Closing it is the caller's, since a case that restarts the core closes each one at its own
// time.
func StartCore(t testing.TB, network *bridge.Network, server *phone.Server, data string) *core.Core {
	dial := server.MakeWebSettings()
	network.Dial = &dial
	c := core.New(app.Host{}.Serve(), nil, network)
	if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: data}); err != nil {
		t.Fatal(err)
	}
	return c
}
