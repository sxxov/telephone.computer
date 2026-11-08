package replay

import (
	"crypto/hmac"
	"crypto/sha256"
	"net/url"
	"strings"
	"unicode"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
)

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

// keystream is n bytes derived from value under the session key. The same
// value always gives the same bytes; without the key nothing links them.
func (s *Scrubber) keystream(domain, value string, n int) []byte {
	out := make([]byte, 0, n+sha256.Size)
	for counter := 0; len(out) < n; counter++ {
		mac := hmac.New(sha256.New, s.key)
		mac.Write([]byte(domain))
		mac.Write([]byte{0})
		mac.Write([]byte(value))
		mac.Write([]byte{0, byte(counter >> 8), byte(counter)})
		out = mac.Sum(out)
	}
	return out[:n]
}

// digits maps a run of ASCII digits to another run of the same length. A run
// that does not start with 0 never maps to one that does.
func (s *Scrubber) digits(run string) string {
	stream := s.keystream("digits", run, len(run))
	out := make([]byte, len(run))
	for i := range out {
		out[i] = '0' + stream[i]%10
	}
	if run[0] != '0' {
		out[0] = '1' + stream[0]%9
	}
	return string(out)
}

// whatsAppOwnUser is whether a JID's user is one of WhatsApp's own, which a
// scrub leaves as it is: its account ("0") and the status broadcast.
func whatsAppOwnUser(user string) bool {
	return user == types.StatusBroadcastJID.User || user == types.PSAJID.User
}

// user maps a JID's user part, which is in userForm: every run of digits
// through digits, however short, so a number reads the same in a JID, a
// mention and a vCard; every run of letters through mask; '-' and '_' stay.
// WhatsApp's own users stay.
func (s *Scrubber) user(part string) string {
	if whatsAppOwnUser(part) {
		return part
	}
	var out strings.Builder
	for start := 0; start < len(part); {
		end := start + 1
		for end < len(part) && sameRunClass(part[start], part[end]) {
			end++
		}
		run := part[start:end]
		switch {
		case isASCIIDigit(rune(run[0])):
			out.WriteString(s.digits(run))
		case isASCIILetter(rune(run[0])):
			out.WriteString(s.mask(run))
		default:
			out.WriteString(run)
		}
		start = end
	}
	return out.String()
}

func sameRunClass(a, b byte) bool {
	return (isASCIIDigit(rune(a)) && isASCIIDigit(rune(b))) || (isASCIILetter(rune(a)) && isASCIILetter(rune(b)))
}

// mapJIDValue maps a JID's user; the server, agent and device stay. A user
// outside userForm, which WhatsApp does not send, is masked whole, and the
// review reports it.
func (s *Scrubber) mapJIDValue(jid types.JID) types.JID {
	if !userForm.MatchString(jid.User) {
		jid.User = s.mask(jid.User)
		return jid
	}
	jid.User = s.user(jid.User)
	return jid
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

// jidString maps a JID written as a string (looksLikeJID holds): the user
// maps, the rest stays.
func (s *Scrubber) jidString(value string) string {
	user, rest := splitJIDString(value)
	return s.user(user) + rest
}

// mask maps an identifier (a message id, a name, a path) to a keyed value of
// the same shape: digits stay digits, ASCII letters stay letters of the same
// case, a hexadecimal id stays hexadecimal, and any other letter, mark or
// digit becomes a keyed choice of its own script and category, so two names
// in one script stay two names. whatsmeow's own id prefix stays so its sends
// are still recognised as its own. A number keeps the digit mapping. Every
// position draws on a keystream of the whole value, so no rune maps alike
// across values.
func (s *Scrubber) mask(value string) string {
	if isDigits(value) && len(value) >= minDigitRun {
		return s.digits(value)
	}
	prefix := ""
	if strings.HasPrefix(value, whatsmeow.WebMessageIDPrefix) && len(value) > len(whatsmeow.WebMessageIDPrefix) {
		prefix, value = whatsmeow.WebMessageIDPrefix, value[len(whatsmeow.WebMessageIDPrefix):]
	}
	runes := []rune(value)
	stream := s.keystream("mask", prefix+value, 2*len(runes))
	hexUpper, hexLower := hexCase(value)
	for i, r := range runes {
		runes[i] = maskRune(r, int(stream[2*i])<<8|int(stream[2*i+1]), hexUpper, hexLower)
	}
	return prefix + string(runes)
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
	case keptRune(r):
		return r
	case isEmoji(r):
		return fillerEmoji
	case isLetterMarkNumber(r):
		set := sameScriptAndCategory(r)
		return set[b%len(set)]
	}
	return placeholder(r)
}

// secretString maps a URL or direct path: a WhatsApp media URL keeps its
// scheme and host, so it still parses, and the rest is masked.
func (s *Scrubber) secretString(value string) string {
	parsed, err := url.Parse(value)
	if err == nil && parsed.Scheme == "https" && isWhatsAppHost(parsed.Host) {
		head := parsed.Scheme + "://" + parsed.Host
		return head + s.mask(strings.TrimPrefix(value, head))
	}
	return s.mask(value)
}

func isWhatsAppHost(host string) bool {
	return strings.HasSuffix(host, ".whatsapp.net") || strings.HasSuffix(host, ".whatsapp.com")
}

// secretBytes maps key material, hashes and blobs to keyed bytes of the same
// length: the same secret maps the same everywhere, and nothing of it remains.
func (s *Scrubber) secretBytes(value []byte) []byte {
	if len(value) == 0 {
		return value
	}
	return s.keystream("bytes", string(value), len(value))
}

// text turns text into filler of the same length in the same script: each
// letter, mark or digit becomes its script's first character of the same
// category, each emoji becomes one emoji, spaces, punctuation and ASCII
// symbols stay, so formatting markers survive, and every other symbol or
// format character becomes its category's placeholder (filler). A run of
// five or more digits maps like a JID user, so a mention ("@60123456789")
// and a vCard number stay consistent; a shorter run becomes zeros.
func (s *Scrubber) text(value string) string {
	runes := []rune(value)
	for start := 0; start < len(runes); {
		if !isASCIIDigit(runes[start]) {
			runes[start] = filler(runes[start])
			start++
			continue
		}
		end := start
		for end < len(runes) && isASCIIDigit(runes[end]) {
			end++
		}
		run := string(runes[start:end])
		if len(run) >= minDigitRun {
			copy(runes[start:end], []rune(s.digits(run)))
		} else {
			copy(runes[start:end], []rune(strings.Repeat("0", len(run))))
		}
		start = end
	}
	return string(runes)
}

func isDigits(value string) bool {
	return value != "" && strings.Trim(value, "0123456789") == ""
}

// hexCase reports whether value is a hexadecimal id in upper or lower case.
// Short values are not: "bad" is a word.
func hexCase(value string) (upper, lower bool) {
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
