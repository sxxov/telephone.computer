//go:build !recorder

package mobile

import (
	"testing"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
)

// A build without the recorder leaves mautrix-whatsapp's MC hook unset, so
// no code of ours sees WhatsApp's events before the connector does.
func TestAReleaseBuildLeavesTheConnectorHookUnset(t *testing.T) {
	if wa.NewMC != nil {
		t.Fatal("connector.NewMC is set in a build without the recorder tag")
	}
}
