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

func parseLineSet(list string) map[string]bool {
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
	return &audit{kept: parseLineSet(keptFieldsList), sizes: parseLineSet(sizeFieldsList), structure: parseLineSet(structureFieldsList),
		tokens: map[string]int{}, names: map[string]int{}, jids: map[string]int{}}
}

func (a *audit) reportAnomaly(path, what, value string) {
	a.anomalies = append(a.anomalies, fmt.Sprintf("%s: %s: %q", path, what, value))
}

func (a *audit) visitString(value string, f field) string {
	if value == "" {
		return value
	}
	rule := classify(f, value)
	if isTimeString(rule, f, value) {
		a.times++
		if n, ok := parseDecimal(value); !ok || readsAsRealTime(n) {
			a.reportAnomaly(f.path, "a real time", value)
		}
		return value
	}
	switch rule {
	case keepToken, keepMIME, keepEmoji:
		a.checkToken(f.path, value)
	case emojiFiller:
		a.reportAnomaly(f.path, "more or other than one emoji, in an emoji field", value)
	case mapJID:
		a.jids[value]++
	case fillText:
		a.text++
		a.checkAlphabet(f.path, value, isInTextAlphabet, "filler text")
	case mapName:
		a.names[value]++
		a.checkAlphabet(f.path, value, isInMaskAlphabet, "a masked name")
	case mapID, mapSecret, rebaseTime, keepSize, zeroValue, dropValue, nestedSync, sealedAgain, errorKind:
		fallthrough
	default:
		a.masked++
		a.checkAlphabet(f.path, value, isInMaskAlphabet, "a masked value")
	}
	return value
}

func (a *audit) checkToken(path, value string) {
	if !a.kept[path] {
		a.reportAnomaly(path, "kept verbatim in a field not on the reviewed list", value)
	}
	a.tokens[path+" "+value]++
}

// checkAlphabet flags a value holding a rune its treatment never writes.
func (a *audit) checkAlphabet(path, value string, allowed func(rune) bool, what string) {
	for _, r := range value {
		if !allowed(r) {
			a.reportAnomaly(path, fmt.Sprintf("%U is outside the alphabet of %s", r, what), value)
			return
		}
	}
}

func (a *audit) mapKey(key, path string) string {
	if validateRule(keepToken, key) == keepToken {
		a.checkToken(path, key)
	} else {
		a.checkAlphabet(path, key, isInTextAlphabet, "filler text")
	}
	return key
}

// visitInteger checks an integer against the scrubber's own rule for it (classifyInteger), so which rule wins, a
// zeroed field before an id's name, is decided in one place: a zeroed field holds 0, an id anything, and any other
// integer no real time, unless the reviewed list makes its field a size.
func (a *audit) visitInteger(n int64, f field, limit uint64) int64 {
	switch classifyInteger(f, n, limit) {
	case zeroValue:
		a.checkZeroed(f, strconv.FormatInt(n, 10))
	case mapID:
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapName, mapSecret, fillText, rebaseTime, keepSize,
		dropValue, nestedSync, sealedAgain, errorKind:
		a.checkRealTime(n, f, limit)
	default: // structure, which the scrub leaves as it is
		a.checkRealTime(n, f, limit)
		if (n >= minPhoneNumber || n <= -minPhoneNumber) && !a.structure[f.path] {
			a.reportAnomaly(f.path, "a number of a phone number's length in a field off the reviewed structure list",
				strconv.FormatInt(n, 10))
		}
	}
	return n
}

// minPhoneNumber is the least integer the review reads as a phone number when the scrub left it as structure: nine
// digits, a national number with its country code.
const minPhoneNumber = 1e8

// checkRealTime flags n if it reads as a real time, unless the reviewed list makes its field a size and n is one.
func (a *audit) checkRealTime(n int64, f field, limit uint64) {
	if limit >= minTimeLimit && readsAsRealTime(n) && (!a.sizes[f.path] || n >= maxSize) {
		a.reportAnomaly(f.path, "a number that reads as a real time", strconv.FormatInt(n, 10))
	}
}

// visitUnsigned checks an unsigned integer as visitInteger checks a signed one, by classifyUnsigned: one above every
// signed value is no time, and only a zeroed field's is checked.
func (a *audit) visitUnsigned(n uint64, f field, limit uint64) uint64 {
	if n <= math.MaxInt64 {
		a.visitInteger(int64(n), f, limit)
		return n
	}
	switch classifyUnsigned(f, n, limit) {
	case zeroValue:
		a.checkZeroed(f, strconv.FormatUint(n, 10))
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapID, mapName, mapSecret, fillText, rebaseTime,
		keepSize, dropValue, nestedSync, sealedAgain, errorKind:
	}
	return n
}

// checkZeroed flags a value in a field the scrubber zeroes.
func (a *audit) checkZeroed(f field, value string) {
	a.reportAnomaly(f.path, "an amount, a date part or a counter that is not zero", value)
}

func (a *audit) visitFloat(n float64, f field) float64 {
	if n != 0 {
		a.reportAnomaly(f.path, "a number the scrubber zeroes", strconv.FormatFloat(n, 'g', -1, 64))
	}
	return n
}

// visitBytes passes keyed bytes, which say nothing. The walker hands the inline
// history's values over one by one instead.
func (a *audit) visitBytes(value []byte, f field) []byte {
	a.secrets++
	return value
}

func (a *audit) noteHistory(path string) {}

// visitSecret returns the recorded secret itself: the review opens a sealed payload to
// check its content, and seals nothing.
func (a *audit) visitSecret(value []byte) []byte { return value }

func (a *audit) noteSealed(path string) {}

func (a *audit) visitTime(at time.Time, f field) time.Time {
	if at.IsZero() {
		return at
	}
	a.times++
	if isRealYear(at) {
		a.reportAnomaly(f.path, "a real time", at.UTC().Format(time.RFC3339Nano))
	}
	return at
}

func (a *audit) visitJID(jid types.JID, f field) types.JID {
	if jid.User == "" {
		return jid
	}
	if !userForm.MatchString(jid.User) {
		a.reportAnomaly(f.path, "a JID whose user is outside the JID grammar", jid.String())
	}
	a.jids[jid.String()]++
	return jid
}

// visitError checks that an error is a kind: a token, never text.
func (a *audit) visitError(err error, f field) error {
	if text := err.Error(); validateRule(keepToken, text) != keepToken {
		a.reportAnomaly(f.path, "an error that is not a kind", text)
	}
	return err
}

func (a *audit) drop(path string) {
	a.reportAnomaly(path, "a value the scrubber drops", "")
}
