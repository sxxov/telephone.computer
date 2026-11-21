package replay

import (
	"math"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/proto/waArmadilloMiTransportAdminMessage"
	"go.mau.fi/whatsmeow/proto/waArmadilloXMA"
	"go.mau.fi/whatsmeow/proto/waConsumerApplication"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/proto/waWeb"
)

// zeroedPaths are integers to zero whose field's name does not say so.
var zeroedPaths = map[string]bool{
	// An amount.
	fieldPath(&waE2E.Money{}, "value"): true,
	// The primary phone's message counter: one count, in time order, across
	// all of its chats, not a position in the message's chat. Kept, it would
	// tell the phone's total message count, and its gaps the messages in
	// chats the recording does not hold. Nothing reads it.
	fieldPath(&waHistorySync.HistorySyncMsg{}, "msgOrderID"): true,
	// A forwarding metric attached to the message and the invitee's actual guest count.
	fieldPath(&waE2E.ContextInfo{}, "forwardReachScore"):                          true,
	fieldPath(&waWeb.EventInviteAdditionalMetadata{}, "selfAdditionalGuestCount"): true,
	// History sync leaves this encryption category as an undocumented int32.
	fieldPath(&waHistorySync.Conversation{}, "nonE2EeType"): true,
	// Lyrics' character positions and times describe the original text and recording.
	fieldPath(&waE2E.MusicMessage_Lyrics_Line{}, "startTimeInMS"):            true,
	fieldPath(&waE2E.MusicMessage_Lyrics_Line{}, "endTimeInMS"):              true,
	fieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "startIndex"):    true,
	fieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "endIndex"):      true,
	fieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "startOffsetMS"): true,
	fieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "endOffsetMS"):   true,
}

// idPaths are integers to map as ids whose field's name does not say so.
var idPaths = map[string]bool{
	// A bag of integers under string keys, for the data a business asks to
	// share: any one of them can be an id or a phone number.
	fieldPath(&waE2E.ContextInfo_DataSharingContext_Parameters{}, "intData"): true,
}

// timePaths are integers holding an absolute time whose field's name does
// not say so.
var timePaths = map[string]bool{
	// When the customer last ordered, beside createdAt and modifiedAt.
	fieldPath(&waSyncAction.CustomerDataAction{}, "lastOrder"): true,
	// When the business's opening hours were read, in milliseconds.
	fieldPath(&waE2E.ContextInfo_BusinessInteractionPills_UnauthenticatedBusinessMetadata{},
		"businessIsOpenSnapshotMS"): true,
	// When a click-to-WhatsApp ad's promotion reply expires, in Unix seconds.
	fieldPath(&waE2E.ContextInfo_ExternalAdReplyInfo{}, "ctwaPromoResponseExpiresAtSeconds"): true,
	// When an extended content message's target expires, in Unix seconds.
	fieldPath(&waArmadilloXMA.ExtendedContentMessage{}, "targetExpiringAtSec"): true,
	// When a group or newsletter admin invite expires, in Unix seconds (msgconv reads one with time.Unix).
	fieldPath(&waConsumerApplication.ConsumerApplication_GroupInviteMessage{}, "inviteExpiration"): true,
	fieldPath(&waE2E.GroupInviteMessage{}, "inviteExpiration"):                                     true,
	fieldPath(&waE2E.NewsletterAdminInviteMessage{}, "inviteExpiration"):                           true,
	// Shared-device secret validity in milliseconds. Small relative lifetimes stay relative.
	fieldPath(&waSyncAction.SharedDeviceSecretAction{}, "ttlMS"): true,
	// When the AI rate limit lifts, in Unix seconds.
	fieldPath(&waArmadilloMiTransportAdminMessage.MiTransportAdminMessage_XmatGenAIRateLimitUpsell{},
		"rateLimitUntilSec"): true,
}

// isIDField marks an integer id, by its path or its name.
func isIDField(f field) bool {
	return idPaths[f.path] || isIDName(f.name)
}

// isTimeField marks an integer that holds an absolute time, by its path or
// its name.
func isTimeField(f field) bool {
	return timePaths[f.path] || isTimestampName(f.name)
}

// isZeroed marks integers that are content: money, calendar parts and the
// phone's message counter.
func isZeroed(f field) bool {
	lower := strings.ToLower(f.name)
	return zeroedPaths[f.path] || containsAny(lower, []string{"amount", "birthday"}) ||
		lower == "year" || lower == "month" || lower == "dayofmonth" || lower == "hour" || lower == "minute"
}

func isSizeName(name string) bool {
	return hasAnySuffix(strings.ToLower(name), sizeSuffixes)
}

// integerRule decides an integer's treatment. limit is the largest value its
// type holds; under minTimeLimit it cannot be a time. The empty treatment
// is structure (a length, a count, an enumeration, a duration): it stays.
func integerRule(f field, n int64, limit uint64) treatment {
	switch {
	case n == 0:
		return ""
	case isZeroed(f):
		return zeroValue
	case isIDField(f):
		return mapID
	case isTimeField(f) && (n >= minUnixSeconds || n <= -minUnixSeconds):
		return rebaseTime
	case limit < minTimeLimit || !readsAsRealTime(n):
		return ""
	case isSizeName(f.name) && n < maxSize:
		return keepSize
	}
	return rebaseTime
}

// unsignedRule is integerRule for an unsigned integer. One above every signed
// value is zeroed or mapped as an id if its field says so, and otherwise
// kept: it is above every time's magnitude, so a hash or a flag set.
func unsignedRule(f field, n uint64, limit uint64) treatment {
	switch {
	case n <= math.MaxInt64:
		return integerRule(f, int64(n), limit)
	case isZeroed(f):
		return zeroValue
	case isIDField(f):
		return mapID
	}
	return ""
}

// readsAsRealTime reports whether n, read as Unix seconds, milliseconds,
// microseconds or nanoseconds, falls in the years real WhatsApp times do.
func readsAsRealTime(n int64) bool {
	for _, at := range []time.Time{time.Unix(n, 0), time.UnixMilli(n), time.UnixMicro(n), time.Unix(0, n)} {
		if isRealYear(at) {
			return true
		}
	}
	return false
}

// isRealYear reports a time in the years real WhatsApp times fall in; no
// time the scrubber rebases does.
func isRealYear(at time.Time) bool {
	year := at.UTC().Year()
	return year >= firstRealYear && year <= lastRealYear
}
