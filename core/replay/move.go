package replay

import (
	"math"
	"time"

	"go.mau.fi/whatsmeow/types"
)

// MoveTimes returns a copy of value, a recorded line's value, with the times the scrubber moved onto Epoch moved on
// again, onto start: start plus the time's distance from Epoch. A replay serves a case as if its recording began at
// start, so a served message is dated near now, not in 2100, and the case's intervals stay as recorded. Nothing else
// in value changes: ids, sizes, counts and every other integer the scrubber kept stay, as it left them. An integer
// moves only in a field the scrubber rebases by its name or path (isTimeField): a kept integer, such as a colour's
// ARGB, may read as a time in the scrubbed years, and its value cannot say which it is. So an integer the scrubber
// rebased only because its value read as a real time, in a field named for none, would stay in the scrubbed years:
// the review refuses a recording that holds one until timePaths names its field. A string of digits moves as the
// scrubber rebased it, only in a field named for a time (isTimeString).
func MoveTimes(value any, start time.Time) any {
	return valueWalk{leaf: timeMover{start: start}}.walkValue(value)
}

// scrubbedYears is how far either side of Epoch's year a scrubbed time falls: as far as real times reach either side of
// a recording's start.
const scrubbedYears = lastRealYear - firstRealYear

// timeMover is the walk's leaves for MoveTimes: it moves each scrubbed time and keeps every other value.
type timeMover struct{ start time.Time }

func (m timeMover) visitInteger(n int64, f field, limit uint64) int64 {
	if n < minUnixSeconds || limit < minTimeLimit || isIDField(f) || isZeroed(f) || !isTimeField(f) {
		return n
	}
	if moved, ok := m.moveUnix(n); ok && moved >= 0 && uint64(moved) <= limit {
		return moved
	}
	return n
}

func (m timeMover) visitUnsigned(n uint64, f field, limit uint64) uint64 {
	if n > math.MaxInt64 {
		return n
	}
	return uint64(m.visitInteger(int64(n), f, limit))
}

// moveUnix moves a Unix time in seconds, milliseconds, microseconds or nanoseconds that reads as a scrubbed one, in the
// same unit; it reports false for any other integer.
func (m timeMover) moveUnix(n int64) (int64, bool) {
	switch {
	case isScrubbedYear(time.Unix(n, 0)):
		return m.start.Unix() + n - Epoch.Unix(), true
	case isScrubbedYear(time.UnixMilli(n)):
		return m.start.UnixMilli() + n - Epoch.UnixMilli(), true
	case isScrubbedYear(time.UnixMicro(n)):
		return m.start.UnixMicro() + n - Epoch.UnixMicro(), true
	case isScrubbedYear(time.Unix(0, n)):
		return m.start.UnixNano() + n - Epoch.UnixNano(), true
	}
	return n, false
}

// isScrubbedYear reports a time in the years a scrubbed time falls in, after every real one: the scrubber puts a time
// at Epoch less its distance before the recording's start, at most the years since firstRealYear, so a recording made
// before 2049 puts every time after lastRealYear.
func isScrubbedYear(at time.Time) bool {
	year := at.UTC().Year()
	return year > lastRealYear && year <= Epoch.Year()+scrubbedYears
}

func (m timeMover) visitTime(at time.Time, _ field) time.Time {
	if !isScrubbedYear(at) {
		return at
	}
	return m.start.Add(at.Sub(Epoch))
}

func (m timeMover) visitString(value string, f field) string {
	if !isTimeString(classify(f, value), f, value) {
		return value
	}
	if n, ok := parseDecimal(value); ok {
		if moved, ok := m.moveUnix(n); ok && moved >= 0 {
			return formatDecimal(moved)
		}
	}
	return value
}

func (timeMover) visitFloat(n float64, _ field) float64     { return n }
func (timeMover) visitBytes(value []byte, _ field) []byte   { return value }
func (timeMover) visitJID(jid types.JID, _ field) types.JID { return jid }
func (timeMover) visitError(err error, _ field) error       { return err }
func (timeMover) mapKey(key string, _ string) string        { return key }
func (timeMover) drop(string)                               {}
func (timeMover) noteHistory(string)                        {}
func (timeMover) visitSecret(value []byte) []byte           { return value }
func (timeMover) noteSealed(string)                         {}
