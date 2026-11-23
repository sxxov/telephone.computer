package replay

import (
	_ "embed"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/types"
)

// The reviewed lists. The scrubber's rules decide which fields keep a string
// verbatim and which integer fields keep a value of a time's magnitude (a
// size or a count); TestScrubKeepsOnlyTheReviewedFields pins what they
// decide to these files, so a rule change shows as a diff someone reviews,
// and the review flags any kept value outside them.
var (
	//go:embed testdata/kept-fields.golden
	keptFieldsList string
	//go:embed testdata/size-fields.golden
	sizeFieldsList string
	//go:embed testdata/structure-fields.golden
	structureFieldsList string
)

func lineSet(list string) map[string]bool {
	set := map[string]bool{}
	for _, line := range strings.Split(list, "\n") {
		if line != "" {
			set[line] = true
		}
	}
	return set
}

// audit is the review's walk over a recorded value as the scrubber left it.
// It changes nothing: each value is checked against what its field's
// treatment writes, re-derived by the scrubber's own rules, and anything a
// scrub cannot have written is an anomaly, listed in full.
type audit struct {
	kept, sizes map[string]bool
	structure   map[string]bool // the integer fields where a phone number may survive as structure
	anomalies   []string
	tokens      map[string]int // "path value", kept verbatim
	names       map[string]int // masked names
	jids        map[string]int
	text        int
	masked      int
	secrets     int
	times       int
}

func newAudit() *audit {
	return &audit{kept: lineSet(keptFieldsList), sizes: lineSet(sizeFieldsList), structure: lineSet(structureFieldsList),
		tokens: map[string]int{}, names: map[string]int{}, jids: map[string]int{}}
}

func (a *audit) flag(path, what, value string) {
	a.anomalies = append(a.anomalies, fmt.Sprintf("%s: %s: %q", path, what, value))
}

func (a *audit) str(value string, f field) string {
	if value == "" {
		return value
	}
	rule := classify(f, value)
	if isTimeString(rule, f, value) {
		a.times++
		if n, ok := parseDecimal(value); !ok || readsAsRealTime(n) {
			a.flag(f.path, "a real time", value)
		}
		return value
	}
	switch rule {
	case keepToken, keepMIME, keepEmoji:
		a.token(f.path, value)
	case emojiFiller:
		a.flag(f.path, "more or other than one emoji, in an emoji field", value)
	case mapJID:
		a.jids[value]++
	case fillText:
		a.text++
		a.alphabet(f.path, value, isInTextAlphabet, "filler text")
	case mapName:
		a.names[value]++
		a.alphabet(f.path, value, isInMaskAlphabet, "a masked name")
	case mapID, mapSecret, rebaseTime, keepSize, zeroValue, dropValue, nestedSync, sealedAgain, errorKind:
		fallthrough
	default:
		a.masked++
		a.alphabet(f.path, value, isInMaskAlphabet, "a masked value")
	}
	return value
}

func (a *audit) token(path, value string) {
	if !a.kept[path] {
		a.flag(path, "kept verbatim in a field not on the reviewed list", value)
	}
	a.tokens[path+" "+value]++
}

// alphabet flags a value holding a rune its treatment never writes.
func (a *audit) alphabet(path, value string, allowed func(rune) bool, what string) {
	for _, r := range value {
		if !allowed(r) {
			a.flag(path, fmt.Sprintf("%U is outside the alphabet of %s", r, what), value)
			return
		}
	}
}

func (a *audit) mapKey(key, path string) string {
	if validateRule(keepToken, key) == keepToken {
		a.token(path, key)
	} else {
		a.alphabet(path, key, isInTextAlphabet, "filler text")
	}
	return key
}

// integer checks an integer against the scrubber's own rule for it (integerRule), so which rule wins, a zeroed field
// before an id's name, is decided in one place: a zeroed field holds 0, an id anything, and any other integer no real
// time, unless the reviewed list makes its field a size.
func (a *audit) integer(n int64, f field, limit uint64) int64 {
	switch classifyInteger(f, n, limit) {
	case zeroValue:
		a.notZero(f, strconv.FormatInt(n, 10))
	case mapID:
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapName, mapSecret, fillText, rebaseTime, keepSize,
		dropValue, nestedSync, sealedAgain, errorKind:
		a.realTime(n, f, limit)
	default: // structure, which the scrub leaves as it is
		a.realTime(n, f, limit)
		if (n >= minPhoneNumber || n <= -minPhoneNumber) && !a.structure[f.path] {
			a.flag(f.path, "a number of a phone number's length in a field off the reviewed structure list",
				strconv.FormatInt(n, 10))
		}
	}
	return n
}

// minPhoneNumber is the least integer the review reads as a phone number when the scrub left it as structure: nine
// digits, a national number with its country code.
const minPhoneNumber = 1e8

// realTime flags n if it reads as a real time, unless the reviewed list makes its field a size and n is one.
func (a *audit) realTime(n int64, f field, limit uint64) {
	if limit >= minTimeLimit && readsAsRealTime(n) && (!a.sizes[f.path] || n >= maxSize) {
		a.flag(f.path, "a number that reads as a real time", strconv.FormatInt(n, 10))
	}
}

// unsigned is integer for an unsigned integer, by unsignedRule: one above every signed value is no time, and only a
// zeroed field's is checked.
func (a *audit) unsigned(n uint64, f field, limit uint64) uint64 {
	if n <= math.MaxInt64 {
		a.integer(int64(n), f, limit)
		return n
	}
	switch classifyUnsigned(f, n, limit) {
	case zeroValue:
		a.notZero(f, strconv.FormatUint(n, 10))
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapID, mapName, mapSecret, fillText, rebaseTime,
		keepSize, dropValue, nestedSync, sealedAgain, errorKind:
	}
	return n
}

// notZero flags a value in a field the scrubber zeroes.
func (a *audit) notZero(f field, value string) {
	a.flag(f.path, "an amount, a date part or a counter that is not zero", value)
}

func (a *audit) float(n float64, f field) float64 {
	if n != 0 {
		a.flag(f.path, "a number the scrubber zeroes", strconv.FormatFloat(n, 'g', -1, 64))
	}
	return n
}

// bytes are keyed bytes, which say nothing. The walker hands the inline
// history's values over one by one instead.
func (a *audit) bytes(value []byte, f field) []byte {
	a.secrets++
	return value
}

func (a *audit) history(path string) {}

// secret is the recorded secret itself: the review opens a sealed payload to
// check its content, and seals nothing.
func (a *audit) secret(value []byte) []byte { return value }

func (a *audit) sealed(path string) {}

func (a *audit) time(at time.Time, f field) time.Time {
	if at.IsZero() {
		return at
	}
	a.times++
	if isRealYear(at) {
		a.flag(f.path, "a real time", at.UTC().Format(time.RFC3339Nano))
	}
	return at
}

func (a *audit) jid(jid types.JID, f field) types.JID {
	if jid.User == "" {
		return jid
	}
	if !userForm.MatchString(jid.User) {
		a.flag(f.path, "a JID whose user is outside the JID grammar", jid.String())
	}
	a.jids[jid.String()]++
	return jid
}

// err is an error's kind: a token, never text.
func (a *audit) err(err error, f field) error {
	if text := err.Error(); validateRule(keepToken, text) != keepToken {
		a.flag(f.path, "an error that is not a kind", text)
	}
	return err
}

func (a *audit) drop(path string) {
	a.flag(path, "a value the scrubber drops", "")
}
