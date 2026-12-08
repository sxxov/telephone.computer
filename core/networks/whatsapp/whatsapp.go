// Package whatsapp is WhatsApp as a network (RFC §5.3). New gives the core mautrix-whatsapp's connector under the
// overrides of the config package beside it. This package holds the recorder's tap too, which only the recorder
// build compiles (recorder_tap.go), the seed cases the replay's tests read (testdata, RFC §9.2), and the test of how
// whatsmeow's lines reach the core's log (log_test.go). Beside it, libsignal routes libsignal's process-wide logger
// to the core's, and core/harness/phone fakes WhatsApp's servers.
package whatsapp

import (
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"

	"telephone.computer/core/bridge"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/core/networks/whatsapp/libsignal"
)

// New is WhatsApp as the core's network: mautrix-whatsapp's connector and the bridge under the config package's
// configs, the liveness probe, what the phone has handed over of each chat's history (history), and the state its client
// reports while connected with the phone long unseen (isLiveWithPhoneOffline); its clients dial as bridgev2's default
// does (bridge.Connector.GetHTTPClientSettings). Its connector is the only one the core builds a
// WhatsApp bridge over, so no WhatsApp bridge exists without libsignal's logger routed to the core's (whatsApp.Init).
func New() *bridge.Network {
	network := &connector.WhatsAppConnector{Config: config.BuildNetwork()}
	return &bridge.Network{Connector: whatsApp{network}, Config: config.BuildBridge(), Probe: probe, History: history,
		Live: isLiveWithPhoneOffline}
}

// isLiveWithPhoneOffline reports whether a state is the Connected mautrix-whatsapp's client rewrites when the account's
// phone has not been seen for 12 days (WhatsAppClient.FillBridgeState): a transient disconnect with wa-phone-offline,
// reported while the connection is up and WhatsApp still takes this device's sends. Upstream marks the rewrite as
// wrong in a TODO.
func isLiveWithPhoneOffline(state status.BridgeState) bool {
	return state.StateEvent == status.StateTransientDisconnect && state.Error == connector.WAPhoneOffline
}

// whatsApp is mautrix-whatsapp's connector, whose Init first routes libsignal's process-wide logger to the bridge's,
// which is the core's (bridge.Build): bridgev2.NewBridge calls it once, before any account exists, let alone connects.
// Its link flow is upstream's pairing code.
type whatsApp struct{ *connector.WhatsAppConnector }

func (w whatsApp) Init(br *bridgev2.Bridge) {
	libsignal.RouteLogger(br.Log)
	w.WhatsAppConnector.Init(br)
}

// linkDescription is the line the owner approved for the Link WhatsApp screen (C127). The apps draw it as the flow's
// detail, so the screens carry no network's words of their own.
const linkDescription = "We only use your number to get your link code from WhatsApp. We never message your contacts."

// GetLoginFlows is the pairing-code flow in the owner's words. Upstream's QR flow is not offered: the product never
// shows a QR code (CN-1), since the phone that links runs WhatsApp itself.
func (w whatsApp) GetLoginFlows() []bridgev2.LoginFlow {
	for _, flow := range w.WhatsAppConnector.GetLoginFlows() {
		if flow.ID == connector.LoginFlowIDPhone {
			return []bridgev2.LoginFlow{{ID: flow.ID, Name: flow.Name, Description: linkDescription}}
		}
	}
	return nil
}
