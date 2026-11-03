package ingest

import (
	"bytes"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // the zones a calendar entry names are checked against it: a server image may have none

	"telephone.computer/server/llm"
)

// The memory contract, ported from v1's MemoryExtractionCandidate (common/contracts/memory.ts): what a memory must be
// beyond its schema before anything else is checked. The schema shapes and bounds each field, and server/llm decoded
// the answer against it; the contract adds that content is not blank and fits in bytes, dates are real, ranges are
// ordered, zones exist, ids are unique and a timed entry cites the message that states its zone (C84, C86, C87).

// memoryJSONMax bounds a memory's JSON, which the commit carries.
const memoryJSONMax = 64 << 10

// MeetsContract says m keeps the memory contract.
func MeetsContract(m llm.Extracted) bool {
	if strings.TrimSpace(m.Content) == "" || len(m.Content) > llm.MemoryBytesMax ||
		len(m.SourceRefIDs) == 0 || len(m.SourceRefIDs) > llm.MemorySourcesMax ||
		len(m.SupersedesIDs) > llm.MemorySupersessionsMax || len(m.Calendar) > llm.CalendarEntriesMax ||
		!unique(m.SourceRefIDs) || !unique(m.SupersedesIDs) {
		return false
	}
	var predecessors []string
	for _, entry := range m.Calendar {
		if !entryValid(entry, m.SourceRefIDs) {
			return false
		}
		if entry.PreviousEntryID != "" {
			predecessors = append(predecessors, entry.PreviousEntryID)
		}
	}
	return unique(predecessors) && jsonSize(m) <= memoryJSONMax
}

func unique(ids []string) bool {
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}

// entryValid says entry is a real date range, a real instant or ordered range in a zone the memory cites the source
// of, or a cancellation of an entry.
func entryValid(entry llm.CalendarEntry, sources []string) bool {
	switch entry.Kind {
	case "date":
		return isDate(entry.FromDate) && isDate(entry.ToDate) && entry.FromDate < entry.ToDate
	case "instant", "range":
		ordered := entry.FromAt < entry.ToAt
		if entry.Kind == "instant" {
			ordered = entry.FromAt == entry.ToAt
		}
		return isInstant(entry.FromAt) && isInstant(entry.ToAt) && ordered && isZone(entry.TimeZone) &&
			slices.Contains(sources, entry.TimeZoneSourceRefID)
	case "cancel":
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

// jsonSize is the length of m's JSON as the commit carries it: its content, citations, supersessions and calendar.
func jsonSize(m llm.Extracted) int {
	type entry struct {
		Kind                string  `json:"kind"`
		PreviousEntryID     *string `json:"previousEntryId"`
		FromDate            string  `json:"fromDate,omitempty"`
		ToDate              string  `json:"toDate,omitempty"`
		FromAt              string  `json:"fromAt,omitempty"`
		ToAt                string  `json:"toAt,omitempty"`
		TimeZone            string  `json:"timeZone,omitempty"`
		TimeZoneSourceRefID string  `json:"timeZoneSourceRefId,omitempty"`
	}
	entries := make([]entry, len(m.Calendar))
	for i, e := range m.Calendar {
		entries[i] = entry{Kind: e.Kind, FromDate: e.FromDate, ToDate: e.ToDate, FromAt: e.FromAt, ToAt: e.ToAt,
			TimeZone: e.TimeZone, TimeZoneSourceRefID: e.TimeZoneSourceRefID}
		if e.PreviousEntryID != "" {
			entries[i].PreviousEntryID = &e.PreviousEntryID
		}
	}
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if encoder.Encode(struct {
		Content       string   `json:"content"`
		SourceRefIDs  []string `json:"sourceRefIds"`
		SupersedesIDs []string `json:"supersedesIds"`
		Calendar      []entry  `json:"calendar"`
	}{m.Content, m.SourceRefIDs, m.SupersedesIDs, entries}) != nil {
		return memoryJSONMax + 1
	}
	return out.Len() - 1
}
