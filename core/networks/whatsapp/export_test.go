package whatsapp

import (
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
)

// UnwrapUpstream returns mautrix-whatsapp's own connector inside network, New's, for a test that reaches its device
// store or message converter.
func UnwrapUpstream(network bridgev2.NetworkConnector) *connector.WhatsAppConnector {
	return network.(whatsApp).WhatsAppConnector
}

// HistoryStep is how long a full sync of a WhatsApp chat waits for the phone's answer before it asks again.
var HistoryStep = history.Step
