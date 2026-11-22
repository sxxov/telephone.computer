package whatsapp

import (
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/core"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/core/networks/whatsapp/libsignallog"
)

// New is WhatsApp as the core's network: mautrix-whatsapp's connector and the bridge under the config package's
// configs, and the liveness probe; its clients dial as bridgev2's default does (bridge.Connector). Its connector is the only one the core builds a WhatsApp bridge over, so no
// WhatsApp bridge exists without libsignal's logger routed to the core's (whatsApp.Init).
func New() *core.Network {
	network := &connector.WhatsAppConnector{Config: config.Network()}
	return &core.Network{Connector: whatsApp{network}, Config: config.Bridge(), Probe: probe}
}

// whatsApp is mautrix-whatsapp's connector, whose Init first routes libsignal's process-wide logger to the bridge's,
// which is the core's (bridge.Build): bridgev2.NewBridge calls it once, before any login exists, let alone connects.
type whatsApp struct{ *connector.WhatsAppConnector }

func (w whatsApp) Init(br *bridgev2.Bridge) {
	libsignallog.Setup(br.Log)
	w.WhatsAppConnector.Init(br)
}
