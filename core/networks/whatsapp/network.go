package whatsapp

import (
	"context"
	"strings"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/store"
	"google.golang.org/protobuf/proto"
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
// Each of its login flows comes twice: as upstream's, and with account-wide full sync (fullSync).
type whatsApp struct{ *connector.WhatsAppConnector }

func (w whatsApp) Init(br *bridgev2.Bridge) {
	libsignallog.Setup(br.Log)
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
// connects if the flow is one of fullSync's. whatsmeow reads that only from its process-wide device properties as it
// builds a pairing's registration, where upstream's Init puts the config's; the core runs one login at a time, so each
// sets the value its own pairing sends.
func (w whatsApp) CreateLogin(ctx context.Context, user *bridgev2.User, flowID string) (bridgev2.LoginProcess, error) {
	flow, full := strings.CutSuffix(flowID, fullSync)
	login, err := w.WhatsAppConnector.CreateLogin(ctx, user, flow)
	if err == nil {
		store.DeviceProps.RequireFullSync = proto.Bool(full)
	}
	return login, err
}
