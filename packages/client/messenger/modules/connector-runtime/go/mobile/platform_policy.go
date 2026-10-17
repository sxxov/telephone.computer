package mobile

import (
	"time"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
)

// Bridge settings of the platform policy (C130, research 2026-10-17T00-49-32
// R5 and R6). They are set explicitly rather than left to the connectors'
// zero values, and platform_policy_test.go fails if any of them changes.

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

// whatsAppInitialConversations is how many of the conversations in the phone's
// first history sync become chats: -1, all of them, upstream's default (research
// 2026-10-17T00-49-32 F19). The sync is the phone's own bounded one (about the
// last three months) because request_full_sync stays off, and zero here, the
// value an unset field has, creates no chat at all: the list stays empty.
const whatsAppInitialConversations = -1

// whatsAppHistoryDispatchWait is how long the connector waits after the last
// history sync chunk before it creates the chats, upstream's default. Left at
// zero it creates them after the first chunk and backfills them from a partial
// history, since a chat already created is not backfilled again.
const whatsAppHistoryDispatchWait = time.Minute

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

// whatsAppBackfillCatchupMessages is the same bound for a chat that already
// has messages and gets more from a later history sync: upstream's default.
const whatsAppBackfillCatchupMessages = 500

// whatsAppBackfillUnreadHours marks a backfilled chat read when its newest
// message is older than this, upstream's thirty days, so old chats do not
// show as unread.
const whatsAppBackfillUnreadHours = 720

// backfillPolicy is the bridge-wide backfill setting. Only WhatsApp has one:
// Messenger and Instagram keep bridgev2's backfill off, so a new thread's
// history is not fetched from Meta (their own bound is ThreadBackfill above).
// The backward queue is off for both; it serves Beeper's server only.
func backfillPolicy(network string) bridgeconfig.BackfillConfig {
	if network != "whatsapp" {
		return bridgeconfig.BackfillConfig{}
	}
	return bridgeconfig.BackfillConfig{
		Enabled:              true,
		MaxInitialMessages:   whatsAppBackfillInitialMessages,
		MaxCatchupMessages:   whatsAppBackfillCatchupMessages,
		UnreadHoursThreshold: whatsAppBackfillUnreadHours,
	}
}

// applyWhatsAppPolicy sets the settings that keep the account quiet toward
// WhatsApp. The account never shows as online (presence is not sent on
// typing), the phone is never asked for its whole history (neither at pairing
// nor on demand), media is not requested on its own, and nothing posts to the
// status broadcast (a send to every contact). WhatsApp's chat
// presence (typing) has no setting upstream: whatsmeow sends it only for a
// Matrix typing event, and the runtime never raises one (the test checks the
// code for the calls).
func applyWhatsAppPolicy(config *wa.Config) {
	config.SendPresenceOnTyping = false
	config.EnableStatusBroadcast = false
	config.DisableStatusBroadcastSend = true
	config.HistorySync.RequestFullSync = false
	config.HistorySync.BackwardsOnDemand = false
	config.HistorySync.MediaRequests.AutoRequestMedia = false
	// What the first sync brings in: the phone's own bounded sync, every
	// conversation in it, created once its chunks have all arrived.
	config.HistorySync.MaxInitialConversations = whatsAppInitialConversations
	config.HistorySync.DispatchWait = whatsAppHistoryDispatchWait
}

// applyMetaPolicy sets the same for Messenger and Instagram: no typing or
// presence, a bounded thread backfill, and no back-to-back full reconnects.
func applyMetaPolicy(source bridgev2.NetworkConnector) {
	switch network := source.(type) {
	case *connector.MetaConnector:
		network.Config.SendPresenceOnTyping = false
		network.Config.MinFullReconnectIntervalSeconds = metaMinFullReconnect
		network.Config.ThreadBackfill.BatchCount = metaThreadBackfillBatches
		network.Config.ThreadBackfill.BatchDelay = metaThreadBackfillDelay
	case *igconnector.IGConnector:
		network.Config.DisableTyping = true
		network.Config.MinFullReconnectIntervalSeconds = metaMinFullReconnect
		network.Config.ThreadBackfill.BatchCount = metaThreadBackfillBatches
		network.Config.ThreadBackfill.BatchDelay = metaThreadBackfillDelay
	}
}
