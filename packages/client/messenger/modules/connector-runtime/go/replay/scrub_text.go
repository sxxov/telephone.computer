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
// except punctuation, spaces and the few structural prefixes named here.

// minDigitRun is the shortest run of digits treated as a number that could
// name someone (a phone number, a LID, a group's creator). Shorter runs in a
// JID are devices, agents or WhatsApp's own users ("0").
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

// user maps a JID's user part: every run of five or more digits through
// digits, so a number reads the same in a JID, a mention and a vCard; letters
// through mask. Shorter digit runs (agent, device) and separators stay.
func (s *Scrubber) user(part string) string {
	if part == types.StatusBroadcastJID.User {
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
		case isASCIIDigit(rune(run[0])) && len(run) >= minDigitRun:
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

// jid maps a JID's user; the server, agent and device stay.
func (s *Scrubber) jid(jid types.JID) types.JID {
	jid.User = s.user(jid.User)
	return jid
}

// looksLikeJID reports whether a string is a JID on one of WhatsApp's
// servers, a bare server ("s.whatsapp.net") included.
func looksLikeJID(value string) bool {
	at := strings.LastIndexByte(value, '@')
	return at != 0 && whatsAppServers[value[at+1:]]
}

// jidString maps a JID written as a string, user part by user part.
func (s *Scrubber) jidString(value string) string {
	at := strings.LastIndexByte(value, '@')
	if at < 0 {
		return value
	}
	return s.user(value[:at]) + value[at:]
}

// mask maps an identifier (a message id, a name, a path) to a keyed value of
// the same shape: digits stay digits, letters stay letters of the same case,
// a hexadecimal id stays hexadecimal, and whatsmeow's own id prefix stays so
// its sends are still recognised as its own. A number keeps the digit mapping.
func (s *Scrubber) mask(value string) string {
	if isDigits(value) && len(value) >= minDigitRun {
		return s.digits(value)
	}
	prefix := ""
	if strings.HasPrefix(value, whatsmeow.WebMessageIDPrefix) && len(value) > len(whatsmeow.WebMessageIDPrefix) {
		prefix, value = whatsmeow.WebMessageIDPrefix, value[len(whatsmeow.WebMessageIDPrefix):]
	}
	runes := []rune(value)
	stream := s.keystream("mask", prefix+value, len(runes))
	hexUpper, hexLower := hexCase(value)
	for i, r := range runes {
		runes[i] = s.maskRune(r, stream[i], hexUpper, hexLower)
	}
	return prefix + string(runes)
}

func (s *Scrubber) maskRune(r rune, b byte, hexUpper, hexLower bool) rune {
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
	}
	return s.filler(r)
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
// category, each emoji becomes one emoji, and punctuation and spaces stay, so
// formatting markers survive. A run of five or more digits maps like a JID
// user, so a mention ("@60123456789") and a vCard number stay consistent.
func (s *Scrubber) text(value string) string {
	runes := []rune(value)
	for start := 0; start < len(runes); {
		if !isASCIIDigit(runes[start]) {
			runes[start] = s.filler(runes[start])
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

// filler is the stand-in for one rune of text.
func (s *Scrubber) filler(r rune) rune {
	switch {
	case isEmoji(r):
		return fillerEmoji
	case isVariationSelector(r):
		return r
	case unicode.IsLetter(r), unicode.IsMark(r), unicode.IsNumber(r):
		return s.representative(r)
	}
	return r
}

func isEmoji(r rune) bool {
	return (r >= 0x1F000 && r <= 0x1FAFF) || (r >= 0x2600 && r <= 0x27BF) || (r >= 0x2B00 && r <= 0x2BFF)
}

func isVariationSelector(r rune) bool {
	return (r >= 0xFE00 && r <= 0xFE0F) || (r >= 0xE0100 && r <= 0xE01EF)
}

// letterCategories are the categories filler keeps apart, so case and the
// difference between letters, marks and digits survive.
var letterCategories = []*unicode.RangeTable{
	unicode.Lu, unicode.Ll, unicode.Lt, unicode.Lm, unicode.Lo,
	unicode.Mn, unicode.Mc, unicode.Me, unicode.Nd, unicode.Nl, unicode.No,
}

// representative is the first rune of r's script in r's category: 'a' for a
// Latin lower-case letter, '0' for an ASCII digit.
func (s *Scrubber) representative(r rune) rune {
	if out, ok := s.representatives[r]; ok {
		return out
	}
	out := firstOfScriptAndCategory(r)
	s.representatives[r] = out
	return out
}

func firstOfScriptAndCategory(r rune) rune {
	var category *unicode.RangeTable
	for _, table := range letterCategories {
		if unicode.Is(table, r) {
			category = table
			break
		}
	}
	for _, script := range unicode.Scripts {
		if !unicode.Is(script, r) {
			continue
		}
		for _, span := range script.R16 {
			for c := rune(span.Lo); c <= rune(span.Hi); c += rune(span.Stride) {
				if unicode.Is(category, c) {
					return c
				}
			}
		}
		for _, span := range script.R32 {
			for c := rune(span.Lo); c <= rune(span.Hi); c += rune(span.Stride) {
				if unicode.Is(category, c) {
					return c
				}
			}
		}
	}
	return 'x'
}

func isASCIIDigit(r rune) bool  { return r >= '0' && r <= '9' }
func isASCIILetter(r rune) bool { return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') }
func isHexRune(r rune) bool {
	return isASCIIDigit(r) || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')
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
