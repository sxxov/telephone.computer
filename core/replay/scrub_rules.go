package replay

import (
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"go.mau.fi/whatsmeow/proto/waE2E"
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
var reactionTextPath = fieldPath(&waE2E.ReactionMessage{}, "text")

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
