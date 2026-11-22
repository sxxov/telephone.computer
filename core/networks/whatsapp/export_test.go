package whatsapp

import (
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
)

// Upstream is mautrix-whatsapp's own connector inside network, New's, for a test that reaches its device store or
// message converter.
func Upstream(network bridgev2.NetworkConnector) *connector.WhatsAppConnector {
	return network.(whatsApp).WhatsAppConnector
}
