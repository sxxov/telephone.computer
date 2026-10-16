package mobile

import (
	"time"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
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
