package mobile

import (
	"time"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
)

// Bridge settings of the platform policy (C130, research 2026-10-17T00-49-32
// R5 and R6). They are applied over upstream's defaults (connector_config.go),
// and platform_policy_test.go fails if any of them changes.

// metaThreadBackfillBatches is how many pages of older threads a Messenger or
// Instagram login may fetch after connecting. Zero fetches none: the first
// sync names the recent threads, and older ones appear when they get a
// message. Upstream's -1 means every thread, which is the full-history fetch
// the policy rules out; a nonzero bound is a decision for the owner, and the
// test caps it at metaThreadBackfillCeiling.
const metaThreadBackfillBatches = 0

// metaThreadBackfillCeiling is the most pages a bounded backfill may ask for,
// about a hundred recent threads at a page of twenty.
const metaThreadBackfillCeiling = 5

// metaThreadBackfillDelay spaces the pages of a backfill, upstream's own
// default, so a raised bound does not burst against Meta.
const metaThreadBackfillDelay = 2 * time.Second

// metaMinFullReconnect is the least time between full reconnects (a new
// sign-in with the saved cookies): upstream's default of an hour. Left at the
// zero value a login could repeat full sign-ins back to back, and repeated
// sign-ins are what Meta answers with a checkpoint.
const metaMinFullReconnect = 3600

// whatsAppBackfillInitialMessages is how many of a new WhatsApp chat's newest
// history messages bridgev2 writes into it, one local event each (the local
// Matrix has no batch send). A thousand is two history windows
// (historyWindowMessages in sync) of one chat, enough for the product's
// whole-history reading of a recent chat. It bounds the work of one unit: the
// connector converts one chat's batch in memory (a few kilobytes a message, an
// estimate, not a measurement), so a thousand is a few megabytes for each chat
// backfilling at once, and it is a thousand one-row writes. Older messages in the history sync are deleted
// after the batch, never kept; the backward queue is off.
const whatsAppBackfillInitialMessages = 1000

// applyBackfillPolicy sets the bridge-wide backfill policy over upstream's
// defaults. Only WhatsApp backfills: Messenger and Instagram keep bridgev2's
// backfill off, so a new thread's history is not fetched from Meta (their own
// bound is metaThreadBackfillBatches). The backward queue is off for all
// three; it serves Beeper's server only. The catch-up bound (500) and the
// unread threshold (thirty days, so old chats do not show as unread) are
// upstream's defaults, pinned by the policy test.
func applyBackfillPolicy(config *bridgeconfig.BackfillConfig, network string) {
	config.Queue.Enabled = false
	config.Queue.Manual = false
	config.Enabled = network == "whatsapp"
	if config.Enabled {
		config.MaxInitialMessages = whatsAppBackfillInitialMessages
	}
}

// applyWhatsAppPolicy sets the settings that keep the account quiet toward
// WhatsApp. The account never shows as online (presence is not sent on
// typing), the phone is never asked for its whole history (neither at pairing
// nor on demand), media is not requested on its own, and nothing posts to the
// status broadcast (a send to every contact). WhatsApp's chat
// presence (typing) has no setting upstream: whatsmeow sends it only for a
// Matrix typing event, and the runtime never raises one (the test checks the
// code for the calls). Most of these equal upstream's defaults today; they are
// set anyway so that a new upstream default cannot quietly lift the policy.
//
// What the first history sync brings in is upstream's default and is not set
// here: the phone's own bounded sync (request_full_sync is off, about the last
// three months) and every conversation in it (max_initial_conversations -1).
// Zero for that, the value an unset field has, creates no chat at all. Chats
// are made five seconds after a chunk is stored, not a minute after the last
// one (dispatch_wait, C150), and history_fill.go completes a chat made before
// an older chunk landed. The policy test pins both.
func applyWhatsAppPolicy(config *wa.Config) {
	config.SendPresenceOnTyping = false
	config.EnableStatusBroadcast = false
	config.DisableStatusBroadcastSend = true
	config.HistorySync.RequestFullSync = false
	config.HistorySync.DispatchWait = whatsAppHistoryDispatchWait
	config.HistorySync.BackwardsOnDemand = false
	config.HistorySync.MediaRequests.AutoRequestMedia = false
}

// applyMessengerPolicy sets the policy for Messenger: no typing presence, a
// bounded thread backfill, and no back-to-back full reconnects.
func applyMessengerPolicy(config *connector.Config) {
	config.SendPresenceOnTyping = false
	config.MinFullReconnectIntervalSeconds = metaMinFullReconnect
	config.ThreadBackfill.BatchCount = metaThreadBackfillBatches
	config.ThreadBackfill.BatchDelay = metaThreadBackfillDelay
}

// applyInstagramPolicy is the same for Instagram.
func applyInstagramPolicy(config *igconnector.Config) {
	config.DisableTyping = true
	config.MinFullReconnectIntervalSeconds = metaMinFullReconnect
	config.ThreadBackfill.BatchCount = metaThreadBackfillBatches
	config.ThreadBackfill.BatchDelay = metaThreadBackfillDelay
}
