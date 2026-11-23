// Package replay records WhatsApp's protocol events below the connector and
// scrubs them into fixtures that are safe to commit (RFC §9.2). It depends
// on whatsmeow, protobuf, shared/digest and its own layout alone. Outside
// it, only tests and files that only the recorder build compiles import it
// (the layers analyzer), so no release build records.
//
// # What a recording is
//
// One JSON object per line (Line): an event whatsmeow dispatched, before
// mautrix-whatsapp handled it; a history chunk the event names; whatsmeow's
// result for a send; the connector's result for a Matrix event. Each value is
// scrubbed (Scrubber) before it is encoded, so nothing raw is written, and
// ReadRecording decodes each line back into whatsmeow's own types for a
// player. A line that does not decode fails the whole recording, named by
// its number and the stage that refused it, quoting nothing of it.
//
// # What the scrubber guarantees
//
//   - Every string and bytes field is transformed unless a reviewed rule names
//     it a structural token and its value validates as one (kept-fields.golden
//     lists those fields); an emoji field keeps exactly one emoji.
//   - Key material, hashes, media URLs and direct paths become keyed bytes or
//     strings of the same length, but for a sealed payload the scrubber could
//     open, which is its scrubbed content sealed again (below); JIDs, LIDs, numbers, ids (integer ids,
//     phone numbers and usernames too) and names map through a keyed hash,
//     consistently everywhere (a mention, a quote, an edit target, the LID
//     map); text becomes filler of the same length in the same script,
//     keeping only spaces, punctuation and ASCII symbols; floats, amounts and
//     the primary phone's message counter (a history message's msgOrderID)
//     are zeroed.
//   - A JID's user maps however short it is; only WhatsApp's own account
//     ("0") and status broadcast stay. A bare server ("bot", "lid") is a JID
//     only in a field named for one; anywhere else it is text.
//   - Every integer that reads as a real time (firstRealYear to
//     lastRealYear, in seconds down to nanoseconds) moves onto Epoch whatever
//     its field's name, except a size of a file in a field size-fields.golden
//     lists. An integer whose name or path says id, time or amount maps,
//     rebases or is zeroed. Any other integer stays as structure (a count, a
//     length, a duration, an enumeration), and the review flags one of
//     minPhoneNumber's nine digits or more in a field off the reviewed
//     structure list (structure-fields.golden).
//   - The key is random per recording and never written.
//   - The same key and input give the same bytes.
//
// The tests prove it by planting a unique value in every field of every type
// a recording holds, and of every protobuf message they reach (through
// interfaces too), a real time in every integer, and finding none afterwards.
//
// # Sealed payloads, and what is not recorded yet
//
// An edit from a phone (secretEncryptedMessage), an encrypted reaction and a
// comment carry their content sealed under the message secret of the message
// they change. The scrubber remembers, in memory only, each real secret it
// scrubs (a message's, a sent message's, a history message's), opens a later
// payload with it, scrubs the content as any message, and seals it again
// under a synthetic secret: the keyed bytes the original's messageSecret
// became, with the mapped nonce and the mapped ids and JIDs in whatsmeow's key
// derivation. A client that receives the scrubbed original opens the scrubbed
// change as whatsmeow does. The review opens it the same way, with the secret
// the original's line carries, and checks the content. A payload whose
// original the scrubber did not see (it came before the recording) stays
// keyed bytes, which nothing opens: record the original in the same case.
//
// An event's or a poll's edit stays keyed bytes until a case records one.
// Poll votes are sealed too, but their content is hashes of the poll's
// options, which no longer match once the options are filler; they stay keyed
// bytes, so record no poll-vote case. Media files are encrypted with their
// media key, which the scrubber maps; they are not recorded.
//
// # Recording workflow
//
//  1. Run the recorder on a Mac, built with the recorder tag (RFC §9.2): it
//     opens the network's connector (bridgev2, mautrix-whatsapp and
//     whatsmeow, tapped at connector.NewMC) and links it to the test number
//     as a companion. Its directory holds the companion's session: it must be
//     outside any checkout (the command refuses one inside) and is deleted
//     after unlinking. No app build records.
//  2. It arms itself: the directory named recorder beside its database makes
//     each run one recording. A recorder build without that directory
//     records nothing.
//  3. Record one case per run, at human pace (C130), from commands on its
//     standard input. Open starts recorder/<start>.jsonl; Close writes
//     <start>.report.json, which says by field what was kept, mapped or
//     dropped, with no values.
//  4. Review both files where they are, outside the repository. The command
//     prints aliases, kinds and counts only, and a runtime error by its kind.
//  5. Review the diff summary:
//     go run ./core/replay/cmd/review -against <committed recording> <recording>,
//     or name the folders, and every recording in them that waits for a
//     stamp is reviewed.
//     It decodes each line into its whatsmeow type, walks it as the scrubber
//     did (the inline history included) and checks each value against what
//     its field's treatment writes. ANOMALIES, listed in full, are values no
//     scrub writes: a rune outside the filler's alphabet, a JID user outside
//     the JID grammar, a verbatim value in a field off the reviewed list, a
//     real time as a time or a number, a non-zero float, a line not in the
//     recorder's encoding, a gap in the line numbers (a line the recorder
//     attempted and lost). It also lists, in full, what a person must judge
//     (every value kept verbatim, every mapped JID, every masked name), the
//     withheld lines, and the change from the committed recording. An
//     anomaly, or a real name, word or number in those lists, stops the
//     commit: the scrubber gets a rule and a test first, then the case is
//     recorded again.
//  6. Approve: the security engineer (Approver) runs the review again with
//     -approve -reviewer security-engineer, on the recording where it is,
//     beside its report (replay.ApproveReview, which every path goes through). It
//     refuses a recording with an anomaly or a withheld line, and one whose
//     report is missing, does not count lost observations, or counts any
//     (one lost at the end leaves no gap in the numbers). The
//     stamp, <recording>.review, holds the digest of the exact bytes
//     reviewed (HashForReview) and the date. The recording and its stamp
//     are copied byte for byte to
//     core/networks/<network>/testdata/<case>/recording.jsonl{,.review}; the
//     report stays outside. TestEveryCommittedRecordingIsReviewed fails for
//     a committed recording without the Approver's dated stamp for its
//     bytes, and for any file under core/replay/testdata/<network>/ without
//     one, a replay's golden among them. The stamp is a guard, not a
//     proof: anyone can pass -reviewer security-engineer. What holds the
//     line is the security engineer reviewing the diff that adds each
//     recording and its stamp, with kept-fields.golden, size-fields.golden
//     and structure-fields.golden in that review; a scrubber change that
//     alters any of the lists gets a fresh security review.
//  7. Commit the recording with its stamp.
package replay

import (
	"bytes"
	"compress/zlib"
	"context"
	"errors"
	"io"
	"math"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"go.mau.fi/whatsmeow"

	"go.mau.fi/whatsmeow/proto/waArmadilloMiTransportAdminMessage"
	"go.mau.fi/whatsmeow/proto/waArmadilloXMA"
	"go.mau.fi/whatsmeow/proto/waConsumerApplication"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	waBinary "go.mau.fi/whatsmeow/binary"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/runtime/protoimpl"
)

// feistelRounds is how many rounds permuteDigits runs: FF1's count, enough that each output digit depends on every
// input digit through the key.
const feistelRounds = 10

// roundDomain names the round function of one round at one length, so no two share a keystream.
func roundDomain(n, round int) string {
	return "digits " + strconv.Itoa(n) + " " + strconv.Itoa(round)
}

// maxWordDigits is the widest half feistelHalf adds in a machine word: two 18-digit numbers sum below 2^64.
const maxWordDigits = 18

// pow10 are the powers of ten a machine word holds, to maxWordDigits.
var pow10 = func() [maxWordDigits + 1]uint64 {
	var out [maxWordDigits + 1]uint64
	out[0] = 1
	for i := 1; i < len(out); i++ {
		out[i] = out[i-1] * 10
	}
	return out
}()

// zeroedPaths are integers to zero whose field's name does not say so.
var zeroedPaths = map[string]bool{
	// An amount.
	formatFieldPath(&waE2E.Money{}, "value"): true,
	// The primary phone's message counter: one count, in time order, across
	// all of its chats, not a position in the message's chat. Kept, it would
	// tell the phone's total message count, and its gaps the messages in
	// chats the recording does not hold. Nothing reads it.
	formatFieldPath(&waHistorySync.HistorySyncMsg{}, "msgOrderID"): true,
	// A forwarding metric attached to the message and the invitee's actual guest count.
	formatFieldPath(&waE2E.ContextInfo{}, "forwardReachScore"):                          true,
	formatFieldPath(&waWeb.EventInviteAdditionalMetadata{}, "selfAdditionalGuestCount"): true,
	// History sync leaves this encryption category as an undocumented int32.
	formatFieldPath(&waHistorySync.Conversation{}, "nonE2EeType"): true,
	// Lyrics' character positions and times describe the original text and recording.
	formatFieldPath(&waE2E.MusicMessage_Lyrics_Line{}, "startTimeInMS"):            true,
	formatFieldPath(&waE2E.MusicMessage_Lyrics_Line{}, "endTimeInMS"):              true,
	formatFieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "startIndex"):    true,
	formatFieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "endIndex"):      true,
	formatFieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "startOffsetMS"): true,
	formatFieldPath(&waE2E.MusicMessage_Lyrics_Line_WordOffset{}, "endOffsetMS"):   true,
}

// idPaths are integers to map as ids whose field's name does not say so.
var idPaths = map[string]bool{
	// A bag of integers under string keys, for the data a business asks to
	// share: any one of them can be an id or a phone number.
	formatFieldPath(&waE2E.ContextInfo_DataSharingContext_Parameters{}, "intData"): true,
}

// timePaths are integers holding an absolute time whose field's name does
// not say so.
var timePaths = map[string]bool{
	// When the customer last ordered, beside createdAt and modifiedAt.
	formatFieldPath(&waSyncAction.CustomerDataAction{}, "lastOrder"): true,
	// When the business's opening hours were read, in milliseconds.
	formatFieldPath(&waE2E.ContextInfo_BusinessInteractionPills_UnauthenticatedBusinessMetadata{},
		"businessIsOpenSnapshotMS"): true,
	// When a click-to-WhatsApp ad's promotion reply expires, in Unix seconds.
	formatFieldPath(&waE2E.ContextInfo_ExternalAdReplyInfo{}, "ctwaPromoResponseExpiresAtSeconds"): true,
	// When an extended content message's target expires, in Unix seconds.
	formatFieldPath(&waArmadilloXMA.ExtendedContentMessage{}, "targetExpiringAtSec"): true,
	// When a group or newsletter admin invite expires, in Unix seconds (msgconv reads one with time.Unix).
	formatFieldPath(&waConsumerApplication.ConsumerApplication_GroupInviteMessage{}, "inviteExpiration"): true,
	formatFieldPath(&waE2E.GroupInviteMessage{}, "inviteExpiration"):                                     true,
	formatFieldPath(&waE2E.NewsletterAdminInviteMessage{}, "inviteExpiration"):                           true,
	// Shared-device secret validity in milliseconds. Small relative lifetimes stay relative.
	formatFieldPath(&waSyncAction.SharedDeviceSecretAction{}, "ttlMS"): true,
	// When the AI rate limit lifts, in Unix seconds.
	formatFieldPath(&waArmadilloMiTransportAdminMessage.MiTransportAdminMessage_XmatGenAIRateLimitUpsell{},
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

// classifyInteger decides an integer's treatment. limit is the largest value its
// type holds; under minTimeLimit it cannot be a time. The empty treatment
// is structure (a length, a count, an enumeration, a duration): it stays.
func classifyInteger(f field, n int64, limit uint64) treatment {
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

// classifyUnsigned is classifyInteger for an unsigned integer. One above every signed
// value is zeroed or mapped as an id if its field says so, and otherwise
// kept: it is above every time's magnitude, so a hash or a flag set.
func classifyUnsigned(f field, n uint64, limit uint64) treatment {
	switch {
	case n <= math.MaxInt64:
		return classifyInteger(f, int64(n), limit)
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

// inlineHistoryPath is the first history sync's blob, carried inside its
// notification: a compressed HistorySync, scrubbed as one rather than
// replaced, so the replay still has the history.
var inlineHistoryPath = formatFieldPath(&waE2E.HistorySyncNotification{}, "initialHistBootstrapInlinePayload")

// maxInlineHistory bounds the decompressed inline blob. WhatsApp sends a few
// hundred kilobytes; a larger blob is treated as opaque bytes.
const maxInlineHistory = 64 << 20

// DecodeHistory decodes a history sync blob as whatsmeow's
// DownloadHistorySync does (zlib, then a HistorySync), without storing
// anything or dispatching events.
func DecodeHistory(blob []byte) (*waHistorySync.HistorySync, error) {
	reader, err := zlib.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, err
	}
	raw, err := io.ReadAll(io.LimitReader(reader, maxInlineHistory+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxInlineHistory {
		return nil, errors.New("replay: history blob over the size bound")
	}
	var history waHistorySync.HistorySync
	if err := (proto.UnmarshalOptions{AllowPartial: true}).Unmarshal(raw, &history); err != nil {
		return nil, err
	}
	return &history, nil
}

// EncodeHistory is DecodeHistory's inverse: the history, marshalled
// deterministically and compressed with zlib, as WhatsApp sends a history
// sync blob.
func EncodeHistory(history *waHistorySync.HistorySync) ([]byte, error) {
	raw, err := proto.MarshalOptions{Deterministic: true, AllowPartial: true}.Marshal(history)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	writer := zlib.NewWriter(&out)
	if _, err := writer.Write(raw); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func parseDecimal(value string) (int64, bool) {
	n, err := strconv.ParseInt(value, 10, 64)
	return n, err == nil
}

func formatDecimal(n int64) string {
	return strconv.FormatInt(n, 10)
}

// treatment is what the scrubber does to one value. The default for a string
// is text, for bytes secret, and for an integer that reads as a time a
// rebase, so a field nobody classified never survives verbatim; only keep,
// mime and emoji pass a string through, and only after it validates.
type treatment string

const (
	keepToken   treatment = "keep"    // a short structural token (a type, a reason)
	keepMIME    treatment = "mime"    // a MIME type
	keepEmoji   treatment = "emoji"   // a reaction: exactly one emoji
	emojiFiller treatment = "emojis"  // an emoji field that held anything else: the filler emoji
	mapJID      treatment = "jid"     // a JID: the user part is mapped
	mapID       treatment = "id"      // an id, string or integer: mapped, consistently
	mapName     treatment = "name"    // a push name, contact name, file name: masked
	mapSecret   treatment = "secret"  // key material, hashes, media URLs and paths
	fillText    treatment = "text"    // content: filler of the same shape
	rebaseTime  treatment = "time"    // an absolute time: only intervals survive
	keepSize    treatment = "size"    // an integer that reads as a time, in a reviewed size or count field
	zeroValue   treatment = "zero"    // a float, an amount, a time that does not fit once rebased
	dropValue   treatment = "drop"    // unknown proto fields, values past the depth bound
	nestedSync  treatment = "history" // an inline history payload, scrubbed as a history sync
	sealedAgain treatment = "sealed"  // a sealed payload, opened, its content scrubbed, sealed under its synthetic secret
	errorKind   treatment = "error"   // an error, replaced by its kind
)

// field is where a value sits: its path names the declaring type and field
// ("types.MessageInfo.PushName", "WAWebProtobufsE2E.ImageMessage.mediaKey");
// name is the field's own name, or the key inside a Go map.
type field struct {
	path  string
	name  string
	index int  // the element's index in a list, or -1
	named bool // a named string type of whatsmeow's types or events package
}

const appStateIndexPath = "events.AppState.Index"

// reactionTextPath is where a reaction's emoji sits.
var reactionTextPath = formatFieldPath(&waE2E.ReactionMessage{}, "text")

// The explicit rules, by path. Everything else goes by name, then by kind.
var pathRules = map[string]treatment{
	"binary.Node.Tag":                           keepToken,
	"events.AppStateSyncComplete.Name":          keepToken,
	"events.AppStateSyncError.Name":             keepToken,
	"events.MexNotificationData.OpName":         keepToken,
	"events.StreamError.Code":                   keepToken,
	"events.CallOfferNotice.Media":              keepToken,
	"types.GroupInfo.CreatorCountryCode":        keepToken,
	"replay.SendResult.Error":                   keepToken,
	"replay.MatrixResult.Event":                 keepToken,
	"replay.MatrixResult.Error":                 keepToken,
	"replay.Failure.Of":                         keepToken,
	"replay.Failure.Error":                      keepToken,
	reactionTextPath:                            keepEmoji,
	"events.QR.Codes":                           mapSecret,
	"events.PairPasskeyConfirmation.Code":       mapSecret,
	"types.GroupParticipantAddRequest.Code":     mapSecret,
	"types.NewsletterThreadMetadata.InviteCode": mapSecret,
}

// secretWords mark a field holding key material, a hash of content, or a
// way to fetch media.
var secretWords = []string{
	"key", "sha256", "hash", "secret", "token", "salt", "nonce", "signature", "cert", "password",
	"passkey", "thumbnail", "waveform", "sidecar", "url", "uri", "path", "payload", "handle", "blob",
	"fingerprint", "code",
}

// tokenSuffixes mark a structural token field; its value must still validate.
var tokenSuffixes = []string{
	"type", "mode", "reason", "action", "state", "role", "platform", "category", "level", "version",
}

// idSuffixes mark Meta's identifiers, which are not spelled "ID", serial
// numbers, phone numbers ("senderPn") and usernames.
var idSuffixes = []string{"fbid", "igid", "otid", "uuid", "lid", "serial", "pn", "username"}

// sizeSuffixes mark an integer that is a size in bytes, which can reach a
// time's magnitude in seconds (a 1.3 GB video reads as a 2011 time). Only
// that magnitude is kept (maxSize): no file is a terabyte, so a value that
// reads as milliseconds or finer is a time whatever the field's name. The
// fields they keep are pinned by size-fields.golden. Counts are not sizes:
// no real count reaches a billion, so one that does is rebased.
var sizeSuffixes = []string{"length", "size", "bytes"}

// maxSize bounds a kept size: 100 GB, past every file WhatsApp carries.
const maxSize = 1e11

// maxToken bounds a kept token's length, in bytes (tokenForm).
const maxToken = 40

var (
	idName = regexp.MustCompile(`(ID|Id|JID|Jid)s?($|[A-Z_])|^id$`)
	// tokenForm is a kept token: a letter or digit, then up to maxToken-1 letters, digits and _.:-.
	tokenForm = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,` + strconv.Itoa(maxToken-1) + `}$`)
	mimeForm  = regexp.MustCompile(`^[a-z]+/[a-z0-9.+-]+(; ?[a-z]+=[a-z0-9.-]+)*$`)
	// longRun is a run of digits text maps as a number (minDigitRun), which no
	// kept token may hold.
	longRun = regexp.MustCompile(`[0-9]{` + strconv.Itoa(minDigitRun) + `,}`)
	// jidForm is a JID's user as types.JID.String writes it: the user, then an
	// optional agent and device. Anything else is not a JID, however it ends.
	jidForm = regexp.MustCompile(`^[0-9A-Za-z_-]+(\.[0-9]+)?(:[0-9]+)?$`)
	// userForm is a typed JID's user alone.
	userForm = regexp.MustCompile(`^[0-9A-Za-z_-]*$`)
)

// classify decides a string field's treatment.
func classify(f field, value string) treatment {
	return validateRule(classifyField(f, value), value)
}

// classifyField is the field's rule before its value is validated: what a value
// of the right form keeps or maps to.
func classifyField(f field, value string) treatment {
	if rule, ok := pathRules[f.path]; ok {
		return rule
	}
	if f.path == appStateIndexPath {
		return classifyAppStateIndex(f.index, value)
	}
	if f.named {
		return keepToken
	}
	if looksLikeJID(value) || (whatsAppServers[value] && isIDName(f.name)) {
		return mapJID
	}
	return classifyName(f.name)
}

// classifyName decides by the field's own name.
func classifyName(name string) treatment {
	lower := strings.ToLower(name)
	switch {
	case strings.Contains(lower, "mimetype"):
		return keepMIME
	case strings.Contains(lower, "emoji"):
		return keepEmoji
	case containsAny(lower, secretWords) || strings.HasPrefix(lower, "enc") || strings.HasSuffix(name, "IV"):
		return mapSecret
	case isIDName(name):
		return mapID
	case strings.Contains(lower, "name") || strings.Contains(lower, "notify"):
		return mapName
	case hasAnySuffix(lower, tokenSuffixes):
		return keepToken
	}
	return fillText
}

func isIDName(name string) bool {
	return idName.MatchString(name) || hasAnySuffix(strings.ToLower(name), idSuffixes)
}

// classifyAppStateIndex classifies one element of an app state index: the action's
// name, then JIDs, message ids and "0"/"1" flags.
func classifyAppStateIndex(index int, value string) treatment {
	switch {
	case index == 0:
		return keepToken
	case looksLikeJID(value):
		return mapJID
	case value == "0" || value == "1":
		return keepToken
	}
	return mapID
}

// validateRule lets a keep rule pass only a value of its form; anything else is
// text (or, for an emoji field, the filler emoji), so a misfiled identifier
// still does not survive.
func validateRule(rule treatment, value string) treatment {
	switch rule {
	case keepToken:
		if !tokenForm.MatchString(value) || longRun.MatchString(value) {
			return fillText
		}
	case keepMIME:
		if len(value) > 120 || !mimeForm.MatchString(value) {
			return fillText
		}
	case keepEmoji:
		if !isOneEmoji(value) {
			return emojiFiller
		}
	case emojiFiller, mapJID, mapID, mapName, mapSecret, fillText, rebaseTime, keepSize, zeroValue, dropValue,
		nestedSync, sealedAgain, errorKind:
	}
	return rule
}

// looksLikeJID reports whether a string is a JID on one of WhatsApp's
// servers whose user part is in the JID grammar. A bare server is not: "bot",
// "lid" and "broadcast" are words, so fieldRule takes one for a JID only in a
// field named for one.
func looksLikeJID(value string) bool {
	at := strings.LastIndexByte(value, '@')
	return at > 0 && whatsAppServers[value[at+1:]] && jidForm.MatchString(value[:at])
}

// isTimestampName marks an integer or digit string that holds an absolute
// time. The magnitude decides the unit, and a small value (a duration, a
// flag, -1 for "forever") is left alone.
func isTimestampName(name string) bool {
	lower := strings.ToLower(name)
	return lower == "t" || containsAny(lower, []string{"timestamp", "time", "date"}) ||
		hasAnySuffix(lower, []string{"ts", "at", "atms"})
}

// isTimeString reports a string that holds an absolute time as digits, in a
// field named for a time whose rule makes it text: the scrubber rebases it
// as a number, and the review checks it as one.
func isTimeString(rule treatment, f field, value string) bool {
	return rule == fillText && isTimestampName(f.name) && isDigits(value)
}

// isOneEmoji accepts exactly one emoji as a reaction holds it: a flag (two
// regional indicators), one of the subdivision flags, or one pictograph with
// an optional variation selector and skin tone, joined by zero-width joiners
// to at most three more. Letters, digits, keycaps, enclosed letters and tag
// characters that spell anything else are not emoji here.
func isOneEmoji(value string) bool {
	runes := []rune(value)
	if len(runes) == 2 && isRegionalIndicator(runes[0]) && isRegionalIndicator(runes[1]) {
		return true
	}
	if subdivisionFlags[value] {
		return true
	}
	i := 0
	for parts := 1; parts <= 4; parts++ {
		if i >= len(runes) || !isPictograph(runes[i]) {
			return false
		}
		i++
		if i < len(runes) && runes[i] == 0xFE0F {
			i++
		}
		if i < len(runes) && isSkinTone(runes[i]) {
			i++
		}
		if i == len(runes) {
			return true
		}
		if runes[i] != zeroWidthJoiner {
			return false
		}
		i++
	}
	return false
}

// subdivisionFlags are the tag sequences Unicode recommends: England,
// Scotland and Wales. Any other tag sequence spells text.
var subdivisionFlags = map[string]bool{
	"\U0001F3F4\U000E0067\U000E0062\U000E0065\U000E006E\U000E0067\U000E007F": true,
	"\U0001F3F4\U000E0067\U000E0062\U000E0073\U000E0063\U000E0074\U000E007F": true,
	"\U0001F3F4\U000E0067\U000E0062\U000E0077\U000E006C\U000E0073\U000E007F": true,
}

const zeroWidthJoiner = '‍'

// isPictograph is an emoji's base: a symbol in the emoji blocks that is not
// a letter, a digit, a regional indicator or a modifier.
func isPictograph(r rune) bool {
	return isEmoji(r) && !isEnclosedAlphanumeric(r) && unicode.Is(unicode.So, r) && !isSkinTone(r)
}

// isEnclosedAlphanumeric is the emoji block of enclosed letters and digits,
// the regional indicators among them: they spell, so none is a pictograph.
func isEnclosedAlphanumeric(r rune) bool { return r >= 0x1F100 && r <= 0x1F1FF }

func isRegionalIndicator(r rune) bool { return r >= 0x1F1E6 && r <= 0x1F1FF }
func isSkinTone(r rune) bool          { return r >= 0x1F3FB && r <= 0x1F3FF }

func containsAny(value string, words []string) bool {
	for _, word := range words {
		if strings.Contains(value, word) {
			return true
		}
	}
	return false
}

func hasAnySuffix(value string, suffixes []string) bool {
	for _, suffix := range suffixes {
		if strings.HasSuffix(value, suffix) {
			return true
		}
	}
	return false
}

// whatsmeowTokenPackages declare named string types that are enumerations:
// receipt types, presences, addressing modes.
var whatsmeowTokenPackages = map[string]bool{
	"go.mau.fi/whatsmeow/types":        true,
	"go.mau.fi/whatsmeow/types/events": true,
}

func isNamedToken(t reflect.Type) bool {
	return t.Kind() == reflect.String && t.Name() != "string" && whatsmeowTokenPackages[t.PkgPath()]
}

// The rune alphabet. Text keeps only an allowlist of runes (keptRune); a
// letter, mark or digit becomes a rune of its own script and category; an
// emoji becomes fillerEmoji; every other rune becomes its category's
// placeholder. The review checks a scrubbed value against the same alphabet.

// isKeptRune is a rune text and masks keep as it is: spaces and punctuation of
// any script, ASCII symbols (WhatsApp's formatting markers ~ and ` among
// them), line breaks and tabs, and the joiner and variation selectors emoji
// are built with. None of them spells anything.
func isKeptRune(r rune) bool {
	switch {
	case r == '\n' || r == '\t' || r == '\r' || r == zeroWidthJoiner || isVariationSelector(r):
		return true
	case r < 0x80:
		return r >= 0x20 && r < 0x7F && !isASCIIDigit(r) && !isASCIILetter(r)
	}
	return unicode.In(r, unicode.Z, unicode.P)
}

// pickPlaceholder stands in for any other rune, one per category, so neither
// symbols that spell (circled letters, braille, enclosed letters) nor
// invisible format characters (tags, direction marks) carry anything.
func pickPlaceholder(r rune) rune {
	for _, category := range placeholderCategories {
		if unicode.Is(category.table, r) {
			return category.placeholder
		}
	}
	return otherPlaceholder
}

// placeholderCategories are the categories placeholder keeps apart, each with
// its stand-in: math, currency, modifier and other symbols, then format
// characters (a word joiner, which shows nothing either).
var placeholderCategories = []struct {
	table       *unicode.RangeTable
	placeholder rune
}{
	{unicode.Sm, '+'}, {unicode.Sc, '$'}, {unicode.Sk, '^'}, {unicode.So, '□'}, {unicode.Cf, '\u2060'},
}

// otherPlaceholder stands in for a rune of any other category.
const otherPlaceholder = '\uFFFD'

// placeholders are the runes placeholder writes.
var placeholders = func() map[rune]bool {
	written := map[rune]bool{otherPlaceholder: true}
	for _, category := range placeholderCategories {
		written[category.placeholder] = true
	}
	return written
}()

// pickFiller is the stand-in for one rune of text.
func pickFiller(r rune) rune {
	switch {
	case isKeptRune(r):
		return r
	case isEmoji(r):
		return fillerEmoji
	case isLetterMarkNumber(r):
		return findRepresentative(r)
	}
	return pickPlaceholder(r)
}

// isInTextAlphabet reports a rune text can write.
func isInTextAlphabet(r rune) bool {
	return isKeptRune(r) || isASCIIDigit(r) || r == fillerEmoji || placeholders[r] ||
		(isLetterMarkNumber(r) && !isEmoji(r) && findRepresentative(r) == r)
}

// isInMaskAlphabet reports a rune mask can write: any letter, mark or digit
// (masks draw on the whole script), and what text can.
func isInMaskAlphabet(r rune) bool {
	return isKeptRune(r) || r == fillerEmoji || placeholders[r] || (isLetterMarkNumber(r) && !isEmoji(r))
}

// isEmoji covers the emoji blocks, regional indicators and skin tones
// included: in text each becomes fillerEmoji.
func isEmoji(r rune) bool {
	return (r >= 0x1F000 && r <= 0x1FAFF) || (r >= 0x2600 && r <= 0x27BF) || (r >= 0x2B00 && r <= 0x2BFF)
}

func isVariationSelector(r rune) bool {
	return (r >= 0xFE00 && r <= 0xFE0F) || (r >= 0xE0100 && r <= 0xE01EF)
}

func isLetterMarkNumber(r rune) bool {
	return unicode.In(r, unicode.L, unicode.M, unicode.N)
}

// letterCategories are the categories filler and masks keep apart, so case
// and the difference between letters, marks and digits survive.
var letterCategories = []struct {
	name  string
	table *unicode.RangeTable
}{
	{"Lu", unicode.Lu}, {"Ll", unicode.Ll}, {"Lt", unicode.Lt}, {"Lm", unicode.Lm}, {"Lo", unicode.Lo},
	{"Mn", unicode.Mn}, {"Mc", unicode.Mc}, {"Me", unicode.Me}, {"Nd", unicode.Nd}, {"Nl", unicode.Nl}, {"No", unicode.No},
}

// maxRuneSet bounds a script and category's runes kept for masks: enough
// that two names rarely collide, few enough to hold for Han.
const maxRuneSet = 4096

type scriptCategory struct{ script, category string }

var runeSets sync.Map // scriptCategory → []rune

// findRepresentative is the first rune of r's script in r's category: 'a' for a
// Latin lower-case letter, '0' for an ASCII digit.
func findRepresentative(r rune) rune {
	return listSameScriptAndCategory(r)[0]
}

// listSameScriptAndCategory lists runes of r's script in r's category, in code
// point order, up to maxRuneSet; it is never empty.
func listSameScriptAndCategory(r rune) []rune {
	script, scriptName := findScript(r)
	category, categoryName := findCategory(r)
	key := scriptCategory{scriptName, categoryName}
	if found, ok := runeSets.Load(key); ok {
		return found.([]rune)
	}
	var set []rune
	if script != nil && category != nil {
		set = collect(script, category)
	}
	if len(set) == 0 {
		set = []rune{'x'}
	}
	runeSets.Store(key, set)
	return set
}

func collect(script, category *unicode.RangeTable) []rune {
	var set []rune
	for _, span := range script.R16 {
		for c := rune(span.Lo); c <= rune(span.Hi) && len(set) < maxRuneSet; c += rune(span.Stride) {
			if unicode.Is(category, c) {
				set = append(set, c)
			}
		}
	}
	for _, span := range script.R32 {
		for c := rune(span.Lo); c <= rune(span.Hi) && len(set) < maxRuneSet; c += rune(span.Stride) {
			if unicode.Is(category, c) {
				set = append(set, c)
			}
		}
	}
	return set
}

func findScript(r rune) (*unicode.RangeTable, string) {
	for name, table := range unicode.Scripts {
		if unicode.Is(table, r) {
			return table, name
		}
	}
	return nil, ""
}

func findCategory(r rune) (*unicode.RangeTable, string) {
	for _, category := range letterCategories {
		if unicode.Is(category.table, r) {
			return category.table, category.name
		}
	}
	return nil, ""
}

func isASCIIDigit(r rune) bool  { return r >= '0' && r <= '9' }
func isASCIILetter(r rune) bool { return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') }
func isHexRune(r rune) bool {
	return isASCIIDigit(r) || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')
}

// The value transforms. Every one keeps the value's length in runes and its
// punctuation, so structure survives; none returns an original character
// except those keptRune allows (spaces, punctuation, ASCII symbols) and the
// few structural prefixes named here.

// minDigitRun is the shortest run of digits in text treated as a number that
// could name someone (a phone number, a LID, a group's creator); shorter runs
// in text become zeros. A JID's user maps whatever its length.
const minDigitRun = 5

// fillerEmoji stands in for every emoji in text, so a message of emoji stays
// one without saying which.
const fillerEmoji = '\U0001F642'

// whatsAppServers are the JID servers whatsmeow knows; a string is a JID only
// if its server is one of them.
var whatsAppServers = map[string]bool{
	types.DefaultUserServer: true, types.GroupServer: true, types.LegacyUserServer: true,
	types.BroadcastServer: true, types.HiddenUserServer: true, types.MessengerServer: true,
	types.InteropServer: true, types.NewsletterServer: true, types.HostedServer: true,
	types.HostedLIDServer: true, types.BotServer: true,
}

// isWhatsAppOwnUser is whether a JID's user is one of WhatsApp's own, which a
// scrub leaves as it is: its account ("0") and the status broadcast.
func isWhatsAppOwnUser(user string) bool {
	return user == types.StatusBroadcastJID.User || user == types.PSAJID.User
}

func isSameRunClass(a, b byte) bool {
	return (isASCIIDigit(rune(a)) && isASCIIDigit(rune(b))) || (isASCIILetter(rune(a)) && isASCIILetter(rune(b)))
}

// splitJIDString splits a JID written as a string into its user, before its
// agent and device, and the rest; a string without a server is all rest.
func splitJIDString(value string) (user, rest string) {
	at := strings.LastIndexByte(value, '@')
	if at < 0 {
		return "", value
	}
	proper := strings.IndexAny(value[:at], ".:")
	if proper < 0 {
		proper = at
	}
	return value[:proper], value[proper:]
}

func maskRune(r rune, b int, hexUpper, hexLower bool) rune {
	const hexDigits = "0123456789abcdef"
	switch {
	case (hexUpper || hexLower) && isHexRune(r):
		out := rune(hexDigits[b%16])
		if hexUpper {
			out = unicode.ToUpper(out)
		}
		return out
	case isASCIIDigit(r):
		return '0' + rune(b%10)
	case r >= 'a' && r <= 'z':
		return 'a' + rune(b%26)
	case r >= 'A' && r <= 'Z':
		return 'A' + rune(b%26)
	case isKeptRune(r):
		return r
	case isEmoji(r):
		return fillerEmoji
	case isLetterMarkNumber(r):
		set := listSameScriptAndCategory(r)
		return set[b%len(set)]
	}
	return pickPlaceholder(r)
}

func isWhatsAppHost(host string) bool {
	return strings.HasSuffix(host, ".whatsapp.net") || strings.HasSuffix(host, ".whatsapp.com")
}

func isDigits(value string) bool {
	return value != "" && strings.Trim(value, "0123456789") == ""
}

// readHexCase reports whether value is a hexadecimal id in upper or lower case.
// Short values are not: "bad" is a word.
func readHexCase(value string) (upper, lower bool) {
	if len(value) < 8 {
		return false, false
	}
	upper, lower = true, true
	for _, r := range value {
		switch {
		case isASCIIDigit(r):
		case r >= 'A' && r <= 'F':
			lower = false
		case r >= 'a' && r <= 'f':
			upper = false
		default:
			return false, false
		}
	}
	return upper && !lower, lower && !upper
}

// interfaceTypes are the concrete types an interface field may hold in a
// recording, other than protobuf messages (found by their full name).
var interfaceTypes = func() map[string]reflect.Type {
	found := map[string]reflect.Type{}
	for _, value := range []any{"", 0, int32(0), int64(0), uint8(0), uint16(0), uint32(0), uint64(0), false, 0.0,
		[]byte(nil), []string(nil), []any(nil), map[string]any(nil), types.JID{}, time.Time{},
		waBinary.Node{}, []waBinary.Node(nil)} {
		found[reflect.TypeOf(value).String()] = reflect.TypeOf(value)
	}
	return found
}()

const protoTypePrefix = "proto:"

// Epoch is where a scrubbed recording's clock starts: an absolute time t
// becomes Epoch + (t - base), base being the recording's start, so only
// intervals survive. It is far enough ahead that a scrubbed time (history
// reaches back to WhatsApp's start, about twenty years) never looks like a
// real one, so the review can call out any real date that escaped. A time
// whose field cannot hold it once rebased (a signed 32-bit field) is zeroed.
// A player moves Epoch to its own clock.
var Epoch = time.Date(2100, time.January, 1, 0, 0, 0, 0, time.UTC)

// A real WhatsApp time falls between these years; a scrubbed one never does.
const firstRealYear, lastRealYear = 2009, 2060

// A Unix time's magnitude says its unit. A time in seconds is at least
// minUnixSeconds, which is 1973: whatsmeow writes no earlier time but its
// "unset", and a smaller integer is a duration, a count or a flag (-1 for
// "forever"). Each finer unit starts a thousand times higher, where the
// coarser one would reach past the year 5000. Nanoseconds end at
// maxUnixNanos (2065): an integer above it reads as no time.
const (
	minUnixSeconds = 1e8
	minUnixMillis  = 1e11
	minUnixMicros  = 1e14
	minUnixNanos   = 1e17
	maxUnixNanos   = 3e18
)

// minTimeLimit is the least type limit (the largest value an integer type
// holds) that can hold a time: a signed 32-bit integer's, whose seconds reach
// 2038. An integer of a narrower type is never a time, so the scrub leaves
// it and the review does not read it as one.
const minTimeLimit = math.MaxInt32

// Line kinds. An event is what whatsmeow dispatched, before the connector
// handled it. A history chunk is the blob a history notification names,
// fetched and decoded the way whatsmeow does it. A send result is what
// whatsmeow returned for a send. A Matrix result is what the connector said
// of a Matrix event it handled: its type and the error's kind, nothing more.
const (
	KindEvent        = "event"
	KindHistoryChunk = "history_chunk"
	KindSendResult   = "send_result"
	KindMatrixResult = "matrix_result"
	// KindWithheld replaces a value the recorder could not encode. It names
	// the value's type and why, never its content.
	KindWithheld = "withheld"
)

// SendResult is one send through whatsmeow and what it returned.
type SendResult struct {
	To       types.JID
	Message  *waE2E.Message
	Response whatsmeow.SendResponse
	Error    string
}

// MatrixResult is the connector's outcome for one Matrix event: the event's
// type and the kind of error, if any.
type MatrixResult struct {
	Event string
	Error string
}

// Failure is a recorder-side failure to observe something, by kind.
type Failure struct {
	Of    string
	Error string
}

// whatsAppTypes are the values a WhatsApp recording holds: every event type
// whatsmeow's events package declares, and the recorder's own results.
var whatsAppTypes = []any{
	&events.CallOffer{}, &events.CallAccept{}, &events.CallPreAccept{}, &events.CallTransport{},
	&events.CallOfferNotice{}, &events.CallRelayLatency{}, &events.CallTerminate{}, &events.CallReject{},
	&events.UnknownCallEvent{}, &events.Contact{}, &events.PushName{}, &events.BusinessName{}, &events.Pin{},
	&events.Star{}, &events.DeleteForMe{}, &events.Mute{}, &events.Archive{}, &events.MarkChatAsRead{},
	&events.ClearChat{}, &events.DeleteChat{}, &events.PushNameSetting{}, &events.UnarchiveChatsSetting{},
	&events.UserStatusMute{}, &events.LabelEdit{}, &events.LabelAssociationChat{}, &events.LabelAssociationMessage{},
	&events.AppState{}, &events.AppStateSyncComplete{}, &events.AppStateSyncError{}, &events.QR{},
	&events.RotateADVSecret{}, &events.PairSuccess{}, &events.PairError{}, &events.PairPasskeyRequest{},
	&events.PairPasskeyError{}, &events.PairPasskeyConfirmation{}, &events.QRScannedWithoutMultidevice{},
	&events.Connected{}, &events.KeepAliveTimeout{}, &events.KeepAliveRestored{}, &events.LoggedOut{},
	&events.StreamReplaced{}, &events.ManualLoginReconnect{}, &events.TemporaryBan{}, &events.ConnectFailure{},
	&events.ClientOutdated{}, &events.CATRefreshError{}, &events.StreamError{}, &events.Disconnected{},
	&events.HistorySync{}, &events.UndecryptableMessage{}, &events.NewsletterMessageMeta{}, &events.Message{},
	&events.FBMessage{}, &events.Receipt{}, &events.ChatPresence{}, &events.Presence{}, &events.JoinedGroup{},
	&events.GroupInfo{}, &events.Picture{}, &events.UserAbout{}, &events.IdentityChange{},
	&events.PrivacySettings{}, &events.OfflineSyncPreview{}, &events.OfflineSyncCompleted{},
	&events.MediaRetryError{}, &events.MediaRetry{}, &events.Blocklist{}, &events.BlocklistChange{},
	&events.MexNotificationData{}, &events.NewsletterJoin{}, &events.NewsletterLeave{},
	&events.NewsletterMuteChange{}, &events.NewsletterMilestone{}, &events.NewsletterLiveUpdate{},
	&events.NotifyAccountReachoutTimelock{},
	&SendResult{}, &MatrixResult{}, &Failure{},
}

// recordedTypes finds a recorded type by the tag its line carries.
var recordedTypes = func() map[string]reflect.Type {
	found := make(map[string]reflect.Type, len(whatsAppTypes))
	for _, value := range whatsAppTypes {
		found[formatTypeTag(value)] = reflect.TypeOf(value)
	}
	return found
}()

// formatTypeTag names a value's type the way a line carries it, for example
// "*events.Message".
func formatTypeTag(value any) string {
	return reflect.TypeOf(value).String()
}

// whatsmeowErrors are the sentinel errors a result's kind names. Order
// matters only where one wraps another.
var whatsmeowErrors = []struct {
	name string
	err  error
}{
	{"rate_limited", whatsmeow.ErrIQRateOverLimit},
	{"server_error", whatsmeow.ErrServerReturnedError},
	{"not_connected", whatsmeow.ErrNotConnected},
	{"not_logged_in", whatsmeow.ErrNotLoggedIn},
	{"message_timed_out", whatsmeow.ErrMessageTimedOut},
	{"iq_timed_out", whatsmeow.ErrIQTimedOut},
	{"no_session", whatsmeow.ErrNoSession},
	{"unknown_server", whatsmeow.ErrUnknownServer},
	{"recipient_ad_jid", whatsmeow.ErrRecipientADJID},
	{"broadcast_unsupported", whatsmeow.ErrBroadcastListUnsupported},
	{"media_gone", whatsmeow.ErrMediaDownloadFailedWith410},
	{"media_not_found", whatsmeow.ErrMediaDownloadFailedWith404},
	{"media_forbidden", whatsmeow.ErrMediaDownloadFailedWith403},
	{"media_hmac", whatsmeow.ErrInvalidMediaHMAC},
	{"no_url", whatsmeow.ErrNoURLPresent},
	{"deadline", context.DeadlineExceeded},
	{"canceled", context.Canceled},
}

// ClassifyError names an error by the whatsmeow sentinel it wraps, never by its
// text, which can carry identifiers. A server error keeps its numeric code.
func ClassifyError(err error) string {
	if err == nil {
		return ""
	}
	for _, known := range whatsmeowErrors {
		if !errors.Is(err, known.err) {
			continue
		}
		if code := readServerCode(err); code != "" && known.err == whatsmeow.ErrServerReturnedError {
			return known.name + "_" + code
		}
		return known.name
	}
	return "other"
}

// readServerCode returns the code WhatsApp answered a message with, for an error that wraps
// whatsmeow.ErrServerReturnedError ("429" for a rate limit), or "" for any other error. whatsmeow carries the code only
// at the end of the error's text ("%w %d", in send.go and sendfb.go).
func readServerCode(err error) string {
	if !errors.Is(err, whatsmeow.ErrServerReturnedError) {
		return ""
	}
	text := err.Error()
	code, parseErr := strconv.Atoi(text[strings.LastIndexByte(text, ' ')+1:])
	if parseErr != nil || code < 100 || code > 999 {
		return ""
	}
	return strconv.Itoa(code)
}

var timeType = reflect.TypeFor[time.Time]()

var jidType = reflect.TypeFor[types.JID]()

var errorType = reflect.TypeFor[error]()

// isGeneratedMessage reports a generated protobuf message. Implementing
// proto.Message is not enough: events.AppState does so through an embedded
// message, and must be walked as the struct it is.
func isGeneratedMessage(t reflect.Type) bool {
	if t.Kind() != reflect.Pointer || t.Elem().Kind() != reflect.Struct || !t.Implements(messageType) {
		return false
	}
	state, ok := t.Elem().FieldByName("state")
	return ok && len(state.Index) == 1 && state.Type == messageState
}

// findProtoLimit returns the largest value a protobuf integer kind holds, or 0 for a
// kind that is not an integer.
func findProtoLimit(kind protoreflect.Kind) uint64 {
	switch kind {
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return math.MaxInt32
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return math.MaxInt64
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return math.MaxUint32
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return math.MaxUint64
	case protoreflect.BoolKind, protoreflect.EnumKind, protoreflect.FloatKind, protoreflect.DoubleKind,
		protoreflect.StringKind, protoreflect.BytesKind, protoreflect.MessageKind, protoreflect.GroupKind:
	}
	return 0
}

// formatFieldPath returns a protobuf field's path as the walker names it, read from the
// message's own descriptor rather than typed out. A field upstream renames or
// removes stops the package as it loads (every test run, the recorder build
// at start), so no rule naming it can fall back silently. The panic is a
// constant, as every panic in the recorder is (the panics analyzer):
// its traceback's frames name the rule's line.
func formatFieldPath(m proto.Message, name protoreflect.Name) string {
	fd := m.ProtoReflect().Descriptor().Fields().ByName(name)
	if fd == nil {
		panic("replay: a rule names a protobuf field its message does not have")
	}
	return findProtoField(fd).path
}

// findProtoField returns where a protobuf field's values sit: its full name, under
// its own name.
func findProtoField(fd protoreflect.FieldDescriptor) field {
	return field{path: string(fd.FullName()), name: string(fd.Name()), index: -1}
}

// findStructField returns where a Go struct's field sits: the struct type's name,
// then the field's.
func findStructField(t reflect.Type, declared reflect.StructField) field {
	return field{path: t.String() + "." + declared.Name, name: declared.Name, index: -1}
}

// formatEntryName returns the name a Go map's value is classified by: its key's, when
// the key is a token or no string, and "" under any other key, which the
// scrub rewrites, so the review could not classify by it.
func formatEntryName(key reflect.Value) string {
	name := formatMapKeyText(key)
	if key.Kind() == reflect.String && validateRule(keepToken, name) != keepToken {
		return ""
	}
	return name
}

var (
	durationType = reflect.TypeFor[time.Duration]()
	messageType  = reflect.TypeFor[proto.Message]()
	messageState = reflect.TypeFor[protoimpl.MessageState]()
)

func formatMapKeyText(key reflect.Value) string {
	if key.Kind() == reflect.String {
		return key.String()
	}
	return key.Type().String()
}
