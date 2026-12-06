// Package config is the WhatsApp network's config overrides: upstream's example configs, mautrix-whatsapp's and
// bridgev2's, with only the values the core needs changed, which testdata/upstream.diff holds against them (RFC §5.3).
package config

import (
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"

	"telephone.computer/core/bridge"
)

// DeviceName is the name the account's phone shows for the link under Linked devices. It is a browser's name, as CN-4
// and C130 have it for Beeper's bridges, and the one upstream's phone-number pairing already gives the device, so the
// link carries a single name on every path.
const DeviceName = "Chrome (Linux)"

// Displayname names a person as CH-2 says WhatsApp does: their saved name; else a business's own name; else their
// number with "~" and the name they gave themselves; "~" and that name alone when their number is hidden. Upstream's
// default puts that name before the number and never uses the saved name. A person with none of those keeps
// upstream's last resorts.
const Displayname = `{{if .FullName}}{{.FullName}}` +
	`{{else if .BusinessName}}{{.BusinessName}}` +
	`{{else if .Phone}}{{.Phone}}{{if .PushName}} ~{{.PushName}}{{end}}` +
	`{{else if .PushName}}~{{.PushName}}` +
	`{{else}}{{or .RedactedPhone "Unknown user"}}{{end}}`

// BuildNetwork returns upstream's example config for the connector, with the device's name, how people are named, and
// the tags the Matrix side reads pins and archives by set explicitly (RFC §5.3). A chat's older history than the phone
// sent comes by on-demand requests to the phone (backwards_on_demand), which only a chat's own backfill sends
// (BuildBridge). Account-wide full sync stays off by default, as C130 has it.
func BuildNetwork() connector.Config {
	var network connector.Config
	if err := yaml.Unmarshal([]byte(connector.ExampleConfig), &network); err != nil {
		panic(err) // upstream's own example; a test parses it too
	}
	network.OSName = DeviceName
	network.DisplaynameTemplate = Displayname
	network.PinnedTag = bridge.PinnedTag
	network.ArchiveTag = bridge.ArchiveTag
	network.HistorySync.BackwardsOnDemand = true
	if err := network.PostProcess(); err != nil { // compiles the template
		panic(err) // a constant; a test formats names with it
	}
	return network
}

// The backfill values of bridgev2's example config (mxmain's example-config.yaml), which bridgev2 does not fill in:
const (
	// MaxCatchupMessages is the most missed messages a chat backfills after the bridge restarts.
	MaxCatchupMessages = 500
	// UnreadHoursThreshold is the age in hours past which a backfilled chat is marked read, though unread remotely.
	UnreadHoursThreshold = 720
	// QueueBatchSize is how many messages one backfill queue batch fetches.
	QueueBatchSize = 100
	// QueueBatchDelay is how many seconds the backfill queue waits between batches.
	QueueBatchDelay = 20
	// QueueUncapped is the backfill queue's max_batches for no cap on a chat's batches.
	QueueUncapped = -1
)

// BuildBridge returns bridgev2's config for the WhatsApp bridge: what the core's Matrix side needs of every bridge
// (bridge.BuildConfig), and what WhatsApp adds. bridgev2 reads it as given, with no defaults filled in;
// testdata/upstream.diff shows every value that differs from upstream's example.
//
//   - A DM takes its person's name and avatar and follows a rename (private_chat_portal_meta).
//   - History: the backfill queue runs with no cap on its batches (max_batches -1), at upstream's batch sizes and
//     catch-up limits, through all the phone sent. It never asks the phone for more (queue.manual): only a chat's own
//     backfill, bridgev2's ManualBackfill, does, one on-demand request each, so full sync is per chat (RFC §5.3).
//   - unknown_error_auto_reconnect stays unset, so bridgev2 never reconnects behind the lifecycle (RFC §5.6).
func BuildBridge() *bridgeconfig.BridgeConfig {
	config := bridge.BuildConfig()
	config.PrivateChatPortalMeta = true
	config.Backfill.MaxCatchupMessages = MaxCatchupMessages
	config.Backfill.UnreadHoursThreshold = UnreadHoursThreshold
	config.Backfill.Threads.MaxInitialMessages = bridge.InitialBackfill
	config.Backfill.Queue = bridgeconfig.BackfillQueueConfig{Enabled: true, Manual: true, BatchSize: QueueBatchSize,
		BatchDelay: QueueBatchDelay, MaxBatches: QueueUncapped}
	return config
}
