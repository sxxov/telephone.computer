package replay

import (
	"errors"
	"maps"
	"math"
	"strconv"
	"time"

	"go.mau.fi/whatsmeow/types"
)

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
	book secretBook
}

// NewScrubber scrubs with key (a per-recording secret that is never written)
// and makes times relative to base. The base is cut to the second, so a time
// in seconds and the same time in nanoseconds land on the same instant.
func NewScrubber(key []byte, base time.Time) *Scrubber {
	return &Scrubber{key: append([]byte(nil), key...), base: base.Truncate(time.Second),
		report: map[string]int{}, book: secretBook{}}
}

// Scrub returns a scrubbed copy of value. The value itself is not changed.
// A sealed payload whose original this scrubber saw is opened, its content
// scrubbed, and sealed again under the synthetic secret the original's
// messageSecret became (sealed.go).
func (s *Scrubber) Scrub(value any) any {
	return walker{leaf: s, book: s.book}.value(value)
}

// secret is a message secret's synthetic secret: the keyed bytes its
// messageSecret field becomes.
func (s *Scrubber) secret(value []byte) []byte {
	return s.secretBytes(value)
}

func (s *Scrubber) sealed(path string) {
	s.note(sealedAgain, path)
}

// Report says what the scrubber did so far: a count per treatment and field
// path ("keep types.MessageInfo.Type"). It holds no value.
func (s *Scrubber) Report() map[string]int {
	return maps.Clone(s.report)
}

func (s *Scrubber) note(t treatment, path string) {
	s.report[string(t)+" "+path]++
}

func (s *Scrubber) drop(path string) {
	s.note(dropValue, path)
}

// str scrubs one string by its field's treatment.
func (s *Scrubber) str(value string, f field) string {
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
	s.note(rule, f.path)
	switch rule {
	case keepToken, keepMIME, keepEmoji:
		return value
	case emojiFiller:
		return string(fillerEmoji)
	case mapJID:
		return s.jidString(value)
	case mapID, mapName:
		return s.mask(value)
	case mapSecret:
		return s.secretString(value)
	case fillText, rebaseTime, keepSize, zeroValue, dropValue, nestedSync, sealedAgain, errorKind:
	}
	return s.text(value)
}

// mapKey keeps a Go map's string key that is a token (an attribute's name)
// and turns any other into text; either way the report names it.
func (s *Scrubber) mapKey(key, path string) string {
	rule := validated(keepToken, key)
	s.note(rule, path)
	if rule == keepToken {
		return key
	}
	return s.text(key)
}

func (s *Scrubber) jid(jid types.JID, f field) types.JID {
	if jid.User == "" {
		return jid
	}
	s.note(mapJID, f.path)
	return s.mapJIDValue(jid)
}

// err replaces an error with its kind: its text can carry identifiers.
func (s *Scrubber) err(err error, f field) error {
	s.note(errorKind, f.path)
	return errors.New(ErrorKind(err))
}

func (s *Scrubber) float(n float64, f field) float64 {
	if n != 0 {
		s.note(zeroValue, f.path)
	}
	return 0
}

// integer zeroes amounts, maps ids and rebases times, by integerRule; other
// integers (lengths, counts, durations, enumerations) are structure and stay.
// limit is the largest value the field's type holds.
func (s *Scrubber) integer(n int64, f field, limit uint64) int64 {
	rule := integerRule(f, n, limit)
	if rule != "" {
		s.note(rule, f.path)
	}
	switch rule {
	case zeroValue:
		return 0
	case mapID:
		if n < 0 {
			// A signed type holds one more negative value than positive: the least's magnitude is limit+1.
			return -int64(s.idNumber(magnitude(n), min(limit, math.MaxInt64)+1))
		}
		return int64(s.idNumber(uint64(n), limit))
	case rebaseTime:
		if rebased, ok := s.rebaseUnix(n); ok && rebased >= 0 && uint64(rebased) <= limit {
			return rebased
		}
		s.note(zeroValue, f.path)
		return 0
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapName, mapSecret, fillText, keepSize, dropValue,
		nestedSync, sealedAgain, errorKind:
	}
	return n
}

func (s *Scrubber) unsigned(n uint64, f field, limit uint64) uint64 {
	if n <= math.MaxInt64 {
		return uint64(s.integer(int64(n), f, limit))
	}
	rule := unsignedRule(f, n, limit)
	if rule != "" {
		s.note(rule, f.path)
	}
	switch rule {
	case zeroValue:
		return 0
	case mapID:
		return s.idNumber(n, limit)
	case keepToken, keepMIME, keepEmoji, emojiFiller, mapJID, mapName, mapSecret, fillText, rebaseTime, keepSize,
		dropValue, nestedSync, sealedAgain, errorKind:
	}
	return n
}

// magnitude is -n for a negative n, without overflowing at the minimum.
func magnitude(n int64) uint64 {
	return uint64(-(n + 1)) + 1
}

// idNumber maps an integer id as digits does its decimal, so a number maps
// alike in an integer and in a JID or text wherever that fits the integer's
// type, limit being the largest value it holds. Where it does not fit, the
// map walks on through the digit permutation until it does: a walk
// restricted to the values a type holds is a permutation of them, so the ids
// of a type still map one to one. Zero, "unset", stays, and nothing else
// maps to it. An n above limit, which no walk returns to, is zeroed.
func (s *Scrubber) idNumber(n, limit uint64) uint64 {
	if n == 0 || n > limit {
		return 0
	}
	decimal := strconv.FormatUint(n, 10)
	for mapped := s.digits(decimal); ; mapped = s.digits(mapped) {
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

// time moves a time onto Epoch, in UTC so no time zone survives. The zero
// time and times before minUnixSeconds (whatsmeow's "unset") stay as they
// are.
func (s *Scrubber) time(at time.Time, f field) time.Time {
	if at.IsZero() || at.Unix() < minUnixSeconds {
		return at
	}
	s.note(rebaseTime, f.path)
	return Epoch.Add(at.Round(0).Sub(s.base.Round(0))).UTC()
}
