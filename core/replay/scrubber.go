package replay

import (
	"errors"
	"maps"
	"math"
	"strconv"
	"time"

	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"math/big"
	"math/bits"
	"net/url"
	"strings"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
)

// Scrubber turns an observed value into a copy of the same type that is safe
// to commit. Every string and bytes field is transformed unless a rule names
// it a structural token and its value validates as one; identifiers and key
// material map through a keyed hash, so they stay consistent across the
// recording and cannot be recovered without the key; every integer that
// reads as a real time is rebased. The same key, base and input always give
// the same output. A Scrubber is not safe for concurrent use.
type Scrubber struct {
	key    []byte
	base   time.Time
	report map[string]int
	// book holds the message secrets seen so far, real ones, so a later
	// sealed payload is opened and sealed again under its synthetic secret.
	book sealedBook
}

// NewScrubber scrubs with key (a per-recording secret that is never written)
// and makes times relative to base. The base is cut to the second, so a time
// in seconds and the same time in nanoseconds land on the same instant.
func NewScrubber(key []byte, base time.Time) *Scrubber {
	return &Scrubber{key: append([]byte(nil), key...), base: base.Truncate(time.Second),
		report: map[string]int{}, book: sealedBook{}}
}

// Scrub returns a scrubbed copy of value. The value itself is not changed.
// A sealed payload whose original this scrubber saw is opened, its content
// scrubbed, and sealed again under the synthetic secret the original's
// messageSecret became (sealed.go).
func (s *Scrubber) Scrub(value any) any {
	return valueWalk{leaf: s, book: s.book}.walkValue(value)
}

// visitSecret returns a message secret's synthetic secret: the keyed bytes its
// messageSecret field becomes.
func (s *Scrubber) visitSecret(value []byte) []byte {
	return s.mapSecretBytes(value)
}

func (s *Scrubber) noteSealed(path string) {
	s.note(sealedAgain, path)
}

// Report says what the scrubber did so far: a count per rule and field path
// ("keep types.MessageInfo.Type"), the rule a treatment or a finding for the
// review (unnamed-time, unnamed-text-time). A Go map's value's path carries
// its key where the scrub keeps that key as a token (formatReportPath). It
// holds no value.
func (s *Scrubber) Report() map[string]int {
	return maps.Clone(s.report)
}

func (s *Scrubber) note(t treatment, path string) {
	s.report[string(t)+" "+path]++
}

func (s *Scrubber) drop(path string) {
	s.note(dropValue, path)
}

func (s *Scrubber) visitString(value string, f field) string {
	if value == "" {
		return value
	}
	rule := classify(f, value)
	if isTimeString(rule, f, value) {
		if n, ok := parseDecimal(value); ok {
			if rebased, ok := s.rebaseUnix(n); ok {
				s.note(rebaseTime, f.path)
				return formatDecimal(rebased)
			}
		}
	}
	if isUnnamedTimeString(rule, f, value) {
		s.report[reportUnnamedTextTimeRule+" "+formatReportPath(f)]++
	}
	s.note(rule, f.path)
	switch rule {
	case keepToken, keepMIME, keepEmoji:
		return value
	case emojiFiller:
		return string(fillerEmoji)
	case mapJID:
		return s.mapJIDString(value)
	case mapID, mapName:
		return s.mask(value)
	case mapSecret:
		return s.mapSecretString(value)
	case fillText, rebaseTime, keepSize, zeroValue, dropValue, nestedSync, sealedAgain, errorKind:
	}
	return s.mapText(value)
}

// mapKey keeps a Go map's string key that is a token (an attribute's name)
// and turns any other into text; either way the report names it.
func (s *Scrubber) mapKey(key, path string) string {
	rule := validateRule(keepToken, key)
	s.note(rule, path)
	if rule == keepToken {
		return key
	}
	return s.mapText(key)
}

func (s *Scrubber) visitJID(jid types.JID, f field) types.JID {
	if jid.User == "" {
		return jid
	}
	s.note(mapJID, f.path)
	return s.mapJIDValue(jid)
}

// visitError replaces an error with its kind: its text can carry identifiers.
func (s *Scrubber) visitError(err error, f field) error {
	s.note(errorKind, f.path)
	return errors.New(ClassifyError(err))
}

func (s *Scrubber) visitFloat(n float64, f field) float64 {
	if n != 0 {
		s.note(zeroValue, f.path)
	}
	return 0
}

// visitInteger zeroes amounts, maps ids and rebases times, by classifyInteger; other
// integers (lengths, counts, durations, enumerations) are structure and stay.
// limit is the largest value the field's type holds.
func (s *Scrubber) visitInteger(n int64, f field, limit uint64) int64 {
	rule := classifyInteger(f, n, limit)
	if rule != "" {
		s.note(rule, f.path)
	}
	switch rule {
	case zeroValue:
		return 0
	case mapID:
		if n < 0 {
			// A signed type holds one more negative value than positive: the least's magnitude is limit+1.
			return -int64(s.mapIDNumber(measureMagnitude(n), min(limit, math.MaxInt64)+1))
		}
		return int64(s.mapIDNumber(uint64(n), limit))
	case rebaseTime:
		if rebased, ok := s.rebaseUnix(n); ok && rebased >= 0 && uint64(rebased) <= limit {
			if !isTimeField(f) {
				s.report[reportUnnamedTimeRule+" "+f.path]++
			}
			return rebased
		}
		s.note(zeroValue, f.path)
		return 0
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapName, mapSecret, fillText, keepSize, dropValue,
		nestedSync, sealedAgain, errorKind:
	}
	return n
}

func (s *Scrubber) visitUnsigned(n uint64, f field, limit uint64) uint64 {
	if n <= math.MaxInt64 {
		return uint64(s.visitInteger(int64(n), f, limit))
	}
	rule := classifyUnsigned(f, n, limit)
	if rule != "" {
		s.note(rule, f.path)
	}
	switch rule {
	case zeroValue:
		return 0
	case mapID:
		return s.mapIDNumber(n, limit)
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapName, mapSecret, fillText, rebaseTime, keepSize,
		dropValue, nestedSync, sealedAgain, errorKind:
	}
	return n
}

// measureMagnitude is -n for a negative n, without overflowing at the minimum.
func measureMagnitude(n int64) uint64 {
	return uint64(-(n + 1)) + 1
}

// mapIDNumber maps an integer id as mapDigits does its decimal, so a number maps
// alike in an integer and in a JID or text wherever that fits the integer's
// type, limit being the largest value it holds. Where it does not fit, the
// map walks on through the digit permutation until it does: a walk
// restricted to the values a type holds is a permutation of them, so the ids
// of a type still map one to one. Zero, "unset", stays, and nothing else
// maps to it. An n above limit, which no walk returns to, is zeroed.
func (s *Scrubber) mapIDNumber(n, limit uint64) uint64 {
	if n == 0 || n > limit {
		return 0
	}
	decimal := strconv.FormatUint(n, 10)
	for mapped := s.mapDigits(decimal); ; mapped = s.mapDigits(mapped) {
		if value, err := strconv.ParseUint(mapped, 10, 64); err == nil && value <= limit {
			return value
		}
	}
}

// rebaseUnix moves a Unix time in seconds, milliseconds, microseconds or
// nanoseconds (the magnitude says which) onto Epoch. Smaller values are not
// times.
func (s *Scrubber) rebaseUnix(n int64) (int64, bool) {
	switch {
	case n >= minUnixSeconds && n < minUnixMillis:
		return Epoch.Unix() + n - s.base.Unix(), true
	case n >= minUnixMillis && n < minUnixMicros:
		return Epoch.UnixMilli() + n - s.base.UnixMilli(), true
	case n >= minUnixMicros && n < minUnixNanos:
		return Epoch.UnixMicro() + n - s.base.UnixMicro(), true
	case n >= minUnixNanos && n < maxUnixNanos:
		return Epoch.UnixNano() + n - s.base.UnixNano(), true
	}
	return n, false
}

// visitTime moves a time onto Epoch, in UTC so no time zone survives. The zero
// time and times before minUnixSeconds (whatsmeow's "unset") stay as they
// are.
func (s *Scrubber) visitTime(at time.Time, f field) time.Time {
	if at.IsZero() || at.Unix() < minUnixSeconds {
		return at
	}
	s.note(rebaseTime, f.path)
	return Epoch.Add(at.Round(0).Sub(s.base.Round(0))).UTC()
}

// mapDigits maps a run of ASCII digits to another run of the same length, one to one at every length, under the
// recording's key: so two numbers never merge, a number maps alike wherever it appears, and a run starts with 0
// exactly when the original does. It walks the keyed permutation of the runs of its length (permuteDigits) until it
// reaches a run of the original's class; a walk restricted to a class is a permutation of that class.
func (s *Scrubber) mapDigits(run string) string {
	mapped := run
	for {
		mapped = s.permuteDigits(mapped)
		if (mapped[0] == '0') == (run[0] == '0') {
			return mapped
		}
	}
}

// permuteDigits is a keyed permutation of the runs of digits of run's length: a balanced Feistel network over the run's
// two halves, as FF1 builds one, with a round function keyed by the recording's key, the length and the round. A
// single digit is shuffled by the key instead.
func (s *Scrubber) permuteDigits(run string) string {
	n := len(run)
	if n == 1 {
		return string('0' + s.deriveDigitShuffle()[run[0]-'0'])
	}
	a, b := run[:n/2], run[n/2:]
	for round := range feistelRounds {
		a, b = b, s.mixFeistelHalf(a, s.deriveKeystream(formatRoundDomain(n, round), b, len(b)/2+16))
	}
	return a + b
}

// mixFeistelHalf is half plus the round's keyed bytes, modulo 10 to the half's width, written at that width. The bytes
// run well past the width, so their residue is near uniform.
func (s *Scrubber) mixFeistelHalf(half string, keyed []byte) string {
	width := len(half)
	if width <= maxWordDigits {
		modulus := pow10[width]
		var value uint64
		for _, digit := range []byte(half) {
			value = value*10 + uint64(digit-'0')
		}
		hi, lo := binary.BigEndian.Uint64(keyed[:8]), binary.BigEndian.Uint64(keyed[8:16])
		_, residue := bits.Div64(hi%modulus, lo, modulus)
		return fmt.Sprintf("%0*d", width, (value+residue)%modulus)
	}
	sum, _ := new(big.Int).SetString(half, 10)
	sum.Add(sum, new(big.Int).SetBytes(keyed))
	sum.Mod(sum, new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(width)), nil))
	return fmt.Sprintf("%0*s", width, sum.String())
}

// deriveDigitShuffle is the keyed permutation of the ten digits: a Fisher-Yates shuffle drawn from the key.
func (s *Scrubber) deriveDigitShuffle() [10]byte {
	order := [10]byte{0, 1, 2, 3, 4, 5, 6, 7, 8, 9}
	stream := s.deriveKeystream("digits 1", "", 2*len(order))
	for i := len(order) - 1; i > 0; i-- {
		j := (int(stream[2*i])<<8 | int(stream[2*i+1])) % (i + 1)
		order[i], order[j] = order[j], order[i]
	}
	return order
}

// deriveKeystream is n bytes derived from value under the session key. The same
// value always gives the same bytes; without the key nothing links them.
func (s *Scrubber) deriveKeystream(domain, value string, n int) []byte {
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

// mapUser maps a JID's user part, which is in userForm: every run of digits
// through digits, however short, so a number reads the same in a JID, a
// mention and a vCard; every run of letters through mask; '-' and '_' stay.
// WhatsApp's own users stay.
func (s *Scrubber) mapUser(part string) string {
	if isWhatsAppOwnUser(part) {
		return part
	}
	var out strings.Builder
	for start := 0; start < len(part); {
		end := start + 1
		for end < len(part) && isSameRunClass(part[start], part[end]) {
			end++
		}
		run := part[start:end]
		switch {
		case isASCIIDigit(rune(run[0])):
			out.WriteString(s.mapDigits(run))
		case isASCIILetter(rune(run[0])):
			out.WriteString(s.mask(run))
		default:
			out.WriteString(run)
		}
		start = end
	}
	return out.String()
}

// mapJIDValue maps a JID's user; the server, agent and device stay. A user
// outside userForm, which WhatsApp does not send, is masked whole, and the
// review reports it.
func (s *Scrubber) mapJIDValue(jid types.JID) types.JID {
	if !userForm.MatchString(jid.User) {
		jid.User = s.mask(jid.User)
		return jid
	}
	jid.User = s.mapUser(jid.User)
	return jid
}

// mapJIDString maps a JID written as a string (looksLikeJID holds): the user
// maps, the rest stays.
func (s *Scrubber) mapJIDString(value string) string {
	user, rest := splitJIDString(value)
	return s.mapUser(user) + rest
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
		return s.mapDigits(value)
	}
	prefix := ""
	if strings.HasPrefix(value, whatsmeow.WebMessageIDPrefix) && len(value) > len(whatsmeow.WebMessageIDPrefix) {
		prefix, value = whatsmeow.WebMessageIDPrefix, value[len(whatsmeow.WebMessageIDPrefix):]
	}
	runes := []rune(value)
	stream := s.deriveKeystream("mask", prefix+value, 2*len(runes))
	hexUpper, hexLower := readHexCase(value)
	for i, r := range runes {
		runes[i] = maskRune(r, int(stream[2*i])<<8|int(stream[2*i+1]), hexUpper, hexLower)
	}
	return prefix + string(runes)
}

// mapSecretString maps a URL or direct path: a WhatsApp media URL keeps its
// scheme and host, so it still parses, and the rest is masked.
func (s *Scrubber) mapSecretString(value string) string {
	parsed, err := url.Parse(value)
	if err == nil && parsed.Scheme == "https" && isWhatsAppHost(parsed.Host) {
		head := parsed.Scheme + "://" + parsed.Host
		return head + s.mask(strings.TrimPrefix(value, head))
	}
	return s.mask(value)
}

// mapSecretBytes maps key material, hashes and blobs to keyed bytes of the same
// length: the same secret maps the same everywhere, and nothing of it remains.
func (s *Scrubber) mapSecretBytes(value []byte) []byte {
	if len(value) == 0 {
		return value
	}
	return s.deriveKeystream("bytes", string(value), len(value))
}

// mapText turns text into filler of the same length in the same script: each
// letter, mark or digit becomes its script's first character of the same
// category, each emoji becomes one emoji, spaces, punctuation and ASCII
// symbols stay, so formatting markers survive, and every other symbol or
// format character becomes its category's placeholder (filler). A run of
// minDigitRun digits or more maps like a JID user, so a mention
// ("@60123456789") and a vCard number stay consistent; a shorter run
// becomes zeros.
func (s *Scrubber) mapText(value string) string {
	runes := []rune(value)
	for start := 0; start < len(runes); {
		if !isASCIIDigit(runes[start]) {
			runes[start] = pickFiller(runes[start])
			start++
			continue
		}
		end := start
		for end < len(runes) && isASCIIDigit(runes[end]) {
			end++
		}
		run := string(runes[start:end])
		if len(run) >= minDigitRun {
			copy(runes[start:end], []rune(s.mapDigits(run)))
		} else {
			copy(runes[start:end], []rune(strings.Repeat("0", len(run))))
		}
		start = end
	}
	return string(runes)
}

// visitBytes scrubs bytes as a secret. The walker scrubs the inline history blob
// as the history it holds instead, and history notes it.
func (s *Scrubber) visitBytes(value []byte, f field) []byte {
	if len(value) == 0 {
		return value
	}
	s.note(mapSecret, f.path)
	return s.mapSecretBytes(value)
}

func (s *Scrubber) noteHistory(path string) {
	s.note(nestedSync, path)
}
