package mobile

import (
	_ "embed"
	"fmt"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"

	"telephone.computer/connector-runtime/localmatrix"
)

// Connector settings are built from what upstream ships, never from a zero
// value (C131): a zero field is a silent choice, and one such choice (zero
// initial conversations) left the first chat list empty. Each connector
// starts from the example config its package embeds, decoded the way a
// bridge decodes it, then the platform policy (C130) and the app's own
// fields are applied on top. connector_config_golden_test.go compares the
// result with upstream's defaults and fails on any difference that is not on
// its reviewed override list.

// bridgev2Defaults is the bridge: and backfill: sections of bridgev2's shipped
// example config. See the file for why it is a copy and how it is checked.
//
//go:embed bridgev2_defaults.yaml
var bridgev2Defaults []byte

// ownerBridgePrefix is the command prefix of the local bridge. Nothing sends
// commands (there is no Matrix client); it only has to be set.
const ownerBridgePrefix = "!bridge"

// loadWhatsAppConfig sets config to upstream's WhatsApp defaults, the app's
// identity (device name, display-name rule C122) and the C130 policy.
func loadWhatsAppConfig(config *wa.Config) error {
	if err := yaml.Unmarshal([]byte(wa.ExampleConfig), config); err != nil {
		return fmt.Errorf("read upstream WhatsApp defaults: %w", err)
	}
	config.OSName = "Telephone Computer"
	config.DisplaynameTemplate = whatsAppDisplaynameTemplate
	// A call notice would be a message in the chat that nobody sent. Whether
	// calls show in chats is a product decision, so it stays off, as before.
	config.CallStartNotices = false
	applyWhatsAppPolicy(config)
	if err := config.PostProcess(); err != nil {
		return fmt.Errorf("process WhatsApp configuration: %w", err)
	}
	return nil
}

// newMessengerConnector builds the Messenger connector from upstream's
// defaults and the C130 policy.
func newMessengerConnector() (*connector.MetaConnector, error) {
	source := &connector.MetaConnector{}
	if err := yaml.Unmarshal([]byte(connector.ExampleConfig), &source.Config); err != nil {
		return nil, fmt.Errorf("read upstream Messenger defaults: %w", err)
	}
	// The local Matrix has no spaces: a marketplace space would be one more
	// room that no screen lists.
	source.Config.MarketplaceSpace = false
	applyMessengerPolicy(&source.Config)
	return source, nil
}

// newInstagramConnector is the same for Instagram.
func newInstagramConnector() (*igconnector.IGConnector, error) {
	source := &igconnector.IGConnector{}
	if err := yaml.Unmarshal([]byte(igconnector.ExampleConfig), &source.Config); err != nil {
		return nil, fmt.Errorf("read upstream Instagram defaults: %w", err)
	}
	applyInstagramPolicy(&source.Config)
	return source, nil
}

// parseBridgeConfig reads the bridge: and backfill: sections of a bridgev2
// example config the way bridgev2's own main does (it copies the top-level
// backfill section into the bridge settings).
func parseBridgeConfig(document []byte) (bridgeconfig.BridgeConfig, error) {
	var sections struct {
		Bridge   bridgeconfig.BridgeConfig   `yaml:"bridge"`
		Backfill bridgeconfig.BackfillConfig `yaml:"backfill"`
	}
	if err := yaml.Unmarshal(document, &sections); err != nil {
		return bridgeconfig.BridgeConfig{}, fmt.Errorf("read bridgev2 settings: %w", err)
	}
	sections.Bridge.Backfill = sections.Backfill
	return sections.Bridge, nil
}

// newBridgeConfig builds bridgev2's settings for a source network: bridgev2's
// shipped defaults, then the app's fields, then the backfill policy.
func newBridgeConfig(network string) (*bridgeconfig.BridgeConfig, error) {
	config, err := parseBridgeConfig(bridgev2Defaults)
	if err != nil {
		return nil, err
	}
	// The local Matrix has one owner and no client that sends commands.
	// Direct chats are titled at read time (readmodel.chatName), so
	// PrivateChatPortalMeta is off; ghost rows keep tel: identifiers.
	config.CommandPrefix = ownerBridgePrefix
	config.SplitPortals = true
	config.PhoneNumbersInProfile = true
	config.PrivateChatPortalMeta = false
	// There is no Matrix client: no spaces to file chats in, no management
	// room to post status to (the app reads the bridge status itself), and
	// the one Matrix user, the owner, is never removed from a chat.
	config.PersonalFilteringSpaces = false
	config.BridgeStatusNotices = "none"
	config.KickMatrixUsers = false
	// A chat's mute comes only from the source (WhatsApp syncs the owner's mute
	// from another device at any time), and nothing on this side mutes, so
	// there is no Matrix-side mute for a later sync to overwrite. Upstream's
	// true applies a mute only when the portal is created, which left a chat
	// muted later still notifying.
	config.MuteOnlyOnCreate = false
	// Events apply one at a time on the caller's goroutine. Upstream's buffer
	// of 64 gives every portal its own goroutine, so the history sync would
	// start every chat's backfill (up to a thousand messages each, in memory)
	// at once instead of one chat at a time; the local database has one
	// writer connection anyway.
	config.PortalEventBuffer = 0
	config.Permissions = bridgeconfig.PermissionConfig{
		string(localmatrix.OwnerID): &bridgeconfig.Permissions{
			SendEvents: true, Login: true, DoublePuppet: true,
		},
	}
	applyBackfillPolicy(&config.Backfill, network)
	return &config, nil
}
