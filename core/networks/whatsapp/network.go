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
// bridgev2's default does (bridge.Connector). Its connector is the only one the core builds a WhatsApp bridge over, so
// no WhatsApp bridge exists without libsignal's logger routed to the core's (whatsApp.Init).
func New() *bridge.Network {
	network := &connector.WhatsAppConnector{Config: config.BuildNetwork()}
	return &bridge.Network{Connector: whatsApp{network}, Config: config.BuildBridge(), Probe: probe, History: history}
}

// whatsApp is mautrix-whatsapp's connector, whose Init first routes libsignal's process-wide logger to the bridge's,
// which is the core's (bridge.Build): bridgev2.NewBridge calls it once, before any login exists, let alone connects.
// Each of its login flows comes twice: as upstream's, and with account-wide full sync (fullSync).
type whatsApp struct{ *connector.WhatsAppConnector }

func (w whatsApp) Init(br *bridgev2.Bridge) {
	libsignal.RouteLogger(br.Log)
	w.WhatsAppConnector.Init(br)
}

// fullSync ends the id of a login flow that links with account-wide full sync: the phone sends about a year of every
// chat at pairing, not three months (RFC §5.3). WhatsApp fixes it at pairing, so it is a link-time option, off unless
// the user picks it (C130).
const fullSync = "-full-sync"

// GetLoginFlows is upstream's flows, then each again with account-wide full sync.
func (w whatsApp) GetLoginFlows() []bridgev2.LoginFlow {
	flows := w.WhatsAppConnector.GetLoginFlows()
	for _, flow := range flows[:len(flows):len(flows)] {
		flows = append(flows, bridgev2.LoginFlow{ID: flow.ID + fullSync, Name: flow.Name + ", full history",
			Description: flow.Description + ". Your phone sends about a year of every chat, not three months."})
	}
	return flows
}

// CreateLogin is upstream's login for the flow, which asks the phone for account-wide full sync when its pairing
// connects if the flow is one of fullSync's. The choice is the login's own (carried patches whatsmeow 0002 and
// mautrix-whatsapp 0007), so logins that live together each pair with theirs.
func (w whatsApp) CreateLogin(ctx context.Context, user *bridgev2.User, flowID string) (bridgev2.LoginProcess, error) {
	flow, full := strings.CutSuffix(flowID, fullSync)
	login, err := w.WhatsAppConnector.CreateLogin(ctx, user, flow)
	if err != nil {
		return nil, err
	}
	login.(*connector.WALogin).RequireFullSync = full
	return login, nil
}
