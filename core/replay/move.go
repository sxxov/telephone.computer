package replay

import (
	"math"
	"time"

	"go.mau.fi/whatsmeow/types"
)

// MoveTimes returns a copy of value, a recorded line's value, with every time the scrubber moved onto Epoch moved on
// again, onto start: start plus the time's distance from Epoch. A replay serves a case as if its recording began at
// start, so a served message is dated near now, not in 2100, and the case's intervals stay as recorded. Nothing else
// in value changes: ids, sizes and counts stay, as the scrubber left them.
func MoveTimes(value any, start time.Time) any {
	return valueWalk{leaf: timeMover{start: start}}.walkValue(value)
}

// scrubbedYears is how far either side of Epoch's year a scrubbed time falls: as far as real times reach either side of
// a recording's start.
const scrubbedYears = lastRealYear - firstRealYear

// timeMover is the walk's leaves for MoveTimes: it moves each scrubbed time and keeps every other value.
type timeMover struct{ start time.Time }

func (m timeMover) visitInteger(n int64, f field, limit uint64) int64 {
	if n <= 0 || limit < minTimeLimit || isIDField(f) || isZeroed(f) ||
		!isTimeField(f) && isSizeName(f.name) && n < maxSize {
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

// isScrubbedYear reports a time in the years a scrubbed time falls in, which no real one does.
func isScrubbedYear(at time.Time) bool {
	year := at.UTC().Year()
	return year >= Epoch.Year()-scrubbedYears && year <= Epoch.Year()+scrubbedYears
}

func (m timeMover) visitTime(at time.Time, _ field) time.Time {
	if !isScrubbedYear(at) {
		return at
	}
	return m.start.Add(at.Sub(Epoch))
}

func (timeMover) visitString(value string, _ field) string  { return value }
func (timeMover) visitFloat(n float64, _ field) float64     { return n }
func (timeMover) visitBytes(value []byte, _ field) []byte   { return value }
func (timeMover) visitJID(jid types.JID, _ field) types.JID { return jid }
func (timeMover) visitError(err error, _ field) error       { return err }
func (timeMover) mapKey(key string, _ string) string        { return key }
func (timeMover) drop(string)                               {}
func (timeMover) noteHistory(string)                        {}
func (timeMover) visitSecret(value []byte) []byte           { return value }
func (timeMover) noteSealed(string)                         {}
