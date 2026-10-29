//go:build fakeconnector

// Package fakeconnector is a scripted source network for end-to-end builds
// (plan064 M5). It stands in for WhatsApp: the same phone-code pairing steps,
// then a fixed set of chats and messages, and it accepts every text the user
// sends. Only builds with the fakeconnector tag compile it; release builds
// never set the tag (AP-09).
package fakeconnector

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/util/configupgrade"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

// PairingCode is the code the fake phone shows; the runtime accepts only
// codes in WhatsApp's shape.
const PairingCode = "TEST-1234"

// maxDelivered bounds the sends a Network remembers for Delivered.
const maxDelivered = 100

// Delivered is one message the user sent through the fake source: a text, or
// an attachment (Kind: image, video, audio, file or location) with its caption
// as Text.
type Delivered struct {
	AccountID      string
	ConversationID string
	TransactionID  string
	Text           string
	ReplyTo        string
	Kind           string
	FileName       string
}

// LoginMetadata is what the fake keeps with a pairing: when it happened.
// Message times count back from it, so a reconnect replays the same chats.
type LoginMetadata struct {
	PairedAt int64 `json:"paired_at"`
}

// Network is the fake source. One Network serves one runtime.
type Network struct {
	// PairingDelay is how long the pairing code stays on screen before the
	// fake phone accepts it.
	PairingDelay time.Duration
	// Now is the clock pairings record.
	Now func() time.Time
	// After runs the pairing delay; a test holds the code on screen until it
	// has seen it by answering with its own channel.
	After func(time.Duration) <-chan time.Time
	// ReplyAfter runs the delay before a tagged send's reply (reply.go).
	ReplyAfter func(time.Duration) <-chan time.Time
	// Replied, when set, hears each reply's outcome.
	Replied func(error)

	bridge    *bridgev2.Bridge
	mu        sync.Mutex
	delivered []Delivered
	// directMedia is on once the runtime turned direct media on (M3d).
	directMedia atomic.Bool
	// history is what the first replay has sent so far (history.go).
	history historyState
}

var _ bridgev2.NetworkConnector = (*Network)(nil)

// New returns a fake source whose pairing completes after pairingDelay.
func New(pairingDelay time.Duration, now func() time.Time) *Network {
	return &Network{PairingDelay: pairingDelay, Now: now, After: time.After, ReplyAfter: time.After}
}

func (network *Network) Init(bridge *bridgev2.Bridge) {
	network.bridge = bridge
}

func (network *Network) Start(context.Context) error {
	return nil
}

func (network *Network) GetName() bridgev2.BridgeName {
	return bridgev2.BridgeName{
		DisplayName: "WhatsApp (fake)", NetworkID: "whatsapp",
		BeeperBridgeType: "telephone.computer/connector-runtime/fakeconnector",
	}
}

func (network *Network) GetDBMetaTypes() database.MetaTypes {
	return database.MetaTypes{UserLogin: func() any { return &LoginMetadata{} }}
}

func (network *Network) GetCapabilities() *bridgev2.NetworkGeneralCapabilities {
	return &bridgev2.NetworkGeneralCapabilities{}
}

func (network *Network) GetConfig() (string, any, configupgrade.Upgrader) {
	return "", nil, configupgrade.NoopUpgrader
}

func (network *Network) GetBridgeInfoVersion() (int, int) {
	return 1, 1
}

func (network *Network) LoadUserLogin(_ context.Context, login *bridgev2.UserLogin) error {
	metadata, ok := login.Metadata.(*LoginMetadata)
	if !ok || metadata == nil || metadata.PairedAt <= 0 {
		return errors.New("fake source login has no pairing time")
	}
	login.Client = newClient(network, login, time.UnixMilli(metadata.PairedAt))
	return nil
}

func (network *Network) GetLoginFlows() []bridgev2.LoginFlow {
	return []bridgev2.LoginFlow{{Name: "Phone code", Description: "Fake phone pairing", ID: wa.LoginFlowIDPhone}}
}

func (network *Network) CreateLogin(_ context.Context, user *bridgev2.User, flowID string) (bridgev2.LoginProcess, error) {
	if flowID != wa.LoginFlowIDPhone {
		return nil, errors.New("the fake source pairs only with a phone code")
	}
	return &pairing{network: network, user: user}, nil
}

// Deliver accepts one text the user sent in a scripted chat. It fails for a
// chat the script does not have, as a source refuses an unknown chat.
func (network *Network) Deliver(sent Delivered) error {
	if _, ok := scriptChat(networkid.PortalID(sent.ConversationID)); !ok {
		return errors.New("the fake source has no such chat")
	}
	network.mu.Lock()
	defer network.mu.Unlock()
	if len(network.delivered) == maxDelivered {
		network.delivered = network.delivered[1:]
	}
	network.delivered = append(network.delivered, sent)
	if tagged(sent.Text) {
		go network.replyLater(sent)
	}
	return nil
}

// Delivered lists the sends the fake accepted, oldest first.
func (network *Network) Delivered() []Delivered {
	network.mu.Lock()
	defer network.mu.Unlock()
	return append([]Delivered(nil), network.delivered...)
}
