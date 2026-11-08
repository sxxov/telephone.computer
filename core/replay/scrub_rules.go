package replay

import (
	"math"
	"reflect"
	"regexp"
	"strings"
	"time"
	"unicode"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
)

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
	fieldPath(&waE2E.ReactionMessage{}, "text"): keepEmoji,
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

var (
	idName    = regexp.MustCompile(`(ID|Id|JID|Jid)s?($|[A-Z_])|^id$`)
	tokenForm = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,39}$`)
	mimeForm  = regexp.MustCompile(`^[a-z]+/[a-z0-9.+-]+(; ?[a-z]+=[a-z0-9.-]+)*$`)
	longRun   = regexp.MustCompile(`[0-9]{5,}`)
	// jidForm is a JID's user as types.JID.String writes it: the user, then an
	// optional agent and device. Anything else is not a JID, however it ends.
	jidForm = regexp.MustCompile(`^[0-9A-Za-z_-]+(\.[0-9]+)?(:[0-9]+)?$`)
	// userForm is a typed JID's user alone.
	userForm = regexp.MustCompile(`^[0-9A-Za-z_-]*$`)
)

// classify decides a string field's treatment.
func classify(f field, value string) treatment {
	return validated(fieldRule(f, value), value)
}

// fieldRule is the field's rule before its value is validated: what a value
// of the right form keeps or maps to.
func fieldRule(f field, value string) treatment {
	if rule, ok := pathRules[f.path]; ok {
		return rule
	}
	if f.path == appStateIndexPath {
		return appStateIndex(f.index, value)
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

// appStateIndex classifies one element of an app state index: the action's
// name, then JIDs, message ids and "0"/"1" flags.
func appStateIndex(index int, value string) treatment {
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

// validated lets a keep rule pass only a value of its form; anything else is
// text (or, for an emoji field, the filler emoji), so a misfiled identifier
// still does not survive.
func validated(rule treatment, value string) treatment {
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
		nestedSync, errorKind:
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

// zeroedPaths are integers to zero whose field's name does not say so.
var zeroedPaths = map[string]bool{
	// An amount.
	fieldPath(&waE2E.Money{}, "value"): true,
	// The primary phone's message counter: one count, in time order, across
	// all of its chats, not a position in the message's chat. Kept, it would
	// tell the phone's total message count, and its gaps the messages in
	// chats the recording does not hold. Nothing reads it.
	fieldPath(&waHistorySync.HistorySyncMsg{}, "msgOrderID"): true,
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
// type holds; an integer under 32 bits cannot be a time. The empty treatment
// is structure (a length, a count, an enumeration, a duration): it stays.
func integerRule(f field, n int64, limit uint64) treatment {
	switch {
	case n == 0:
		return ""
	case isZeroed(f):
		return zeroValue
	case isIDName(f.name):
		return mapID
	case isTimestampName(f.name) && (n >= 1e8 || n <= -1e8):
		return rebaseTime
	case limit < 1<<31-1 || !readsAsRealTime(n):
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
	case isIDName(f.name):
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
	inBlocks := (r >= 0x1F000 && r <= 0x1F0FF) || (r >= 0x1F200 && r <= 0x1FAFF) ||
		(r >= 0x2600 && r <= 0x27BF) || (r >= 0x2B00 && r <= 0x2BFF)
	return inBlocks && unicode.Is(unicode.So, r) && !isSkinTone(r)
}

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
