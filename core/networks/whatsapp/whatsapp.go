// Package whatsapp is WhatsApp as a network (RFC §5.3). New gives the core mautrix-whatsapp's connector under the
// overrides of the config package beside it. This package holds the recorder's tap too, which only the recorder
// build compiles (recorder_tap.go), the seed cases the replay's tests read (testdata, RFC §9.2), and the test of how
// whatsmeow's lines reach the core's log (log_test.go). Beside it, libsignal routes libsignal's process-wide logger
// to the core's, and core/harness/phone fakes WhatsApp's servers.
package whatsapp

import (
	"context"
	"strings"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/bridge"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/core/networks/whatsapp/libsignal"
)

// New is WhatsApp as the core's network: mautrix-whatsapp's connector and the bridge under the config package's
// configs, the liveness probe, and what the phone has handed over of each chat's history (history); its clients dial as
// bridgev2's default does (bridge.Connector.GetHTTPClientSettings). Its connector is the only one the core builds a
// WhatsApp bridge over, so no WhatsApp bridge exists without libsignal's logger routed to the core's (whatsApp.Init).
func New() *bridge.Network {
	network := &connector.WhatsAppConnector{Config: config.BuildNetwork()}
	return &bridge.Network{Connector: whatsApp{network}, Config: config.BuildBridge(), Probe: probe, History: history}
}

// whatsApp is mautrix-whatsapp's connector, whose Init first routes libsignal's process-wide logger to the bridge's,
// which is the core's (bridge.Build): bridgev2.NewBridge calls it once, before any account exists, let alone connects.
// Each of its link flows comes twice: as upstream's, and with account-wide full sync (fullSyncFlowSuffix).
type whatsApp struct{ *connector.WhatsAppConnector }

func (w whatsApp) Init(br *bridgev2.Bridge) {
	libsignal.RouteLogger(br.Log)
	w.WhatsAppConnector.Init(br)
}

// With account-wide full sync the phone sends about a year of every chat at pairing, not three months (RFC §5.3).
// WhatsApp fixes it at pairing, so it is a link-time option, off unless the user picks it (C130).
const fullSyncFlowSuffix = "-full-sync"

// GetLoginFlows is upstream's flows, then each again with account-wide full sync.
func (w whatsApp) GetLoginFlows() []bridgev2.LoginFlow {
	flows := w.WhatsAppConnector.GetLoginFlows()
	for _, flow := range flows[:len(flows):len(flows)] {
		flows = append(flows, bridgev2.LoginFlow{ID: flow.ID + fullSyncFlowSuffix, Name: flow.Name + ", full history",
			Description: flow.Description + ". Your phone sends about a year of every chat, not three months."})
	}
	return flows
}

// CreateLogin is upstream's login process for the flow, which asks the phone for account-wide full sync when its
// pairing connects if the flow's id ends in fullSyncFlowSuffix. The choice is the link's own (carried patches whatsmeow
// 0002 and mautrix-whatsapp 0007), so links that live together each pair with theirs.
func (w whatsApp) CreateLogin(ctx context.Context, user *bridgev2.User, flowID string) (bridgev2.LoginProcess, error) {
	flow, full := strings.CutSuffix(flowID, fullSyncFlowSuffix)
	process, err := w.WhatsAppConnector.CreateLogin(ctx, user, flow)
	if err != nil {
		return nil, err
	}
	process.(*connector.WALogin).RequireFullSync = full
	return process, nil
}
