package replay

import (
	"reflect"
	"regexp"
	"strings"
	"unicode"
)

// treatment is what the scrubber does to one string or bytes field. The
// default for a string is text and for bytes secret, so a field nobody
// classified never survives verbatim; only keep, mime and emoji pass a value
// through, and only after it validates as a structural token.
type treatment string

const (
	keepToken  treatment = "keep"    // a short structural token (a type, a reason)
	keepMIME   treatment = "mime"    // a MIME type
	keepEmoji  treatment = "emoji"   // a reaction: emoji only
	mapJID     treatment = "jid"     // a JID: the user part is mapped
	mapID      treatment = "id"      // an id: masked, consistently
	mapName    treatment = "name"    // a push name, contact name, file name: masked
	mapSecret  treatment = "secret"  // key material, hashes, media URLs and paths
	fillText   treatment = "text"    // content: filler of the same shape
	rebaseTime treatment = "time"    // an absolute time: only intervals survive
	zeroValue  treatment = "zero"    // a float (coordinates) or an amount: zeroed
	dropValue  treatment = "drop"    // unknown proto fields, values past the depth bound
	nestedSync treatment = "history" // an inline history payload, scrubbed as a history sync
	errorKind  treatment = "error"   // an error, replaced by its kind
)

// field is where a value sits: its path names the declaring type and field
// ("types.MessageInfo.PushName", "WAWebProtobufsE2E.ImageMessage.mediaKey");
// name is the field's own name, or the attribute name inside a map.
type field struct {
	path  string
	name  string
	index int  // the element's index in a list, or -1
	named bool // a named string type of whatsmeow's types or events package
}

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
	"WAWebProtobufsE2E.ReactionMessage.text":    keepEmoji,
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

// idSuffixes mark Meta's identifiers, which are not spelled "ID".
var idSuffixes = []string{"fbid", "igid", "otid", "uuid", "lid"}

var (
	idName    = regexp.MustCompile(`(ID|Id|JID|Jid)s?($|[A-Z_])|^id$`)
	tokenForm = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,39}$`)
	mimeForm  = regexp.MustCompile(`^[a-z]+/[a-z0-9.+-]+(; ?[a-z]+=[a-z0-9.-]+)*$`)
	longRun   = regexp.MustCompile(`[0-9]{5,}`)
)

// classify decides a string field's treatment.
func classify(f field, value string) treatment {
	if rule, ok := pathRules[f.path]; ok {
		return validated(rule, value)
	}
	if f.path == "events.AppState.Index" {
		return appStateIndex(f.index, value)
	}
	if looksLikeJID(value) {
		return mapJID
	}
	if f.named {
		return validated(keepToken, value)
	}
	return validated(classifyName(f.name), value)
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
	case idName.MatchString(name) || hasAnySuffix(lower, idSuffixes):
		return mapID
	case strings.Contains(lower, "name") || strings.Contains(lower, "notify"):
		return mapName
	case hasAnySuffix(lower, tokenSuffixes):
		return keepToken
	}
	return fillText
}

// appStateIndex classifies one element of an app state index: the action's
// name, then JIDs, message ids and "0"/"1" flags.
func appStateIndex(index int, value string) treatment {
	switch {
	case index == 0:
		return validated(keepToken, value)
	case looksLikeJID(value):
		return mapJID
	case value == "0" || value == "1":
		return keepToken
	}
	return mapID
}

// validated lets a keep rule pass only a value of its form; anything else is
// text, so a misfiled identifier still does not survive.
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
		if !isEmojiOnly(value) {
			return fillText
		}
	}
	return rule
}

// isEmojiOnly accepts a reaction: at most 16 runes of emoji, symbols, joiners
// and variation selectors, and nothing a word is made of.
func isEmojiOnly(value string) bool {
	if len([]rune(value)) > 16 {
		return false
	}
	for _, r := range value {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsSpace(r) || unicode.IsPunct(r) {
			return false
		}
	}
	return true
}

// isTimestampName marks an integer or digit string that holds an absolute
// time. The magnitude decides the unit, and a small value (a duration, a
// flag, -1 for "forever") is left alone.
func isTimestampName(name string) bool {
	lower := strings.ToLower(name)
	return lower == "t" || containsAny(lower, []string{"timestamp", "time", "date"}) ||
		hasAnySuffix(lower, []string{"ts", "at", "atms"})
}

// isZeroedName marks integers that are content: money and calendar parts.
func isZeroedName(name string) bool {
	lower := strings.ToLower(name)
	return containsAny(lower, []string{"amount", "birthday"}) ||
		lower == "year" || lower == "month" || lower == "dayofmonth" || lower == "hour" || lower == "minute"
}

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
