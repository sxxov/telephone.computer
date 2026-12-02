package llm

import (
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // the zones a calendar entry names are checked against it: a server image may have none
)

// The memory contract, ported from v1's MemoryExtractionCandidate (common/contracts/memory.ts): what a memory must be
// beyond its schema before anything else is checked. The schema shapes and bounds each field, and parseExtract
// decoded the answer against it; the contract adds that content is not blank and fits in bytes, dates are real,
// ranges are ordered, zones exist, ids are unique, a timed entry cites the message that states its zone (C84, C86,
// C87), and the memory's JSON fits the commit.

// memoryJSONMax bounds a memory's JSON as the answer wrote it, in bytes: the window's commit carries each memory.
const memoryJSONMax = 64 << 10

// meetsContract says m keeps the memory contract.
func meetsContract(m writtenAnswer) bool {
	if strings.TrimSpace(m.Content) == "" || len(m.Content) > MemoryBytesMax || !isUnique(m.SourceRefIDs) ||
		!isUnique(m.SupersedesIDs) || m.bytes > memoryJSONMax {
		return false
	}
	var predecessors []string
	for _, entry := range m.Calendar {
		if !isEntryValid(entry, m.SourceRefIDs) {
			return false
		}
		if entry.PreviousEntryID != "" {
			predecessors = append(predecessors, entry.PreviousEntryID)
		}
	}
	return isUnique(predecessors)
}

func isUnique(ids []string) bool {
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}

// isEntryValid says entry is a real date range, a real instant or ordered range in a zone the memory cites the source
// of, or a cancellation of an entry.
func isEntryValid(entry CalendarEntry, sources []string) bool {
	switch entry.Kind {
	case CalendarDate:
		return isDate(entry.FromDate) && isDate(entry.ToDate) && entry.FromDate < entry.ToDate
	case CalendarInstant, CalendarRange:
		ordered := entry.FromAt < entry.ToAt
		if entry.Kind == CalendarInstant {
			ordered = entry.FromAt == entry.ToAt
		}
		return isInstant(entry.FromAt) && isInstant(entry.ToAt) && ordered && isZone(entry.TimeZone) &&
			slices.Contains(sources, entry.TimeZoneSourceRefID)
	case CalendarCancel:
		return entry.PreviousEntryID != ""
	}
	return false
}

// isDate says s, which the schema's pattern shaped as YYYY-MM-DD with a month and a day of at most 31, is a real
// Gregorian day, year 0 aside.
func isDate(s string) bool {
	year, errYear := strconv.Atoi(s[:4])
	month, errMonth := strconv.Atoi(s[5:7])
	day, errDay := strconv.Atoi(s[8:10])
	return errYear == nil && errMonth == nil && errDay == nil && year > 0 &&
		day <= time.Date(year, time.Month(month)+1, 0, 0, 0, 0, 0, time.UTC).Day()
}

// isInstant says s, which the schema's pattern shaped as a canonical UTC instant, falls on a real day.
func isInstant(s string) bool { return isDate(s[:10]) }

// isZone says s, which the schema's pattern shaped as UTC, a signed offset or an area/location name, is a zone the
// IANA database knows when it is a name.
func isZone(s string) bool {
	if !strings.Contains(s, "/") {
		return true
	}
	_, err := time.LoadLocation(s)
	return err == nil
}
