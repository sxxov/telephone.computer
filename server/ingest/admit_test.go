package ingest_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
)

// scope is a call that showed s1 (p1's) and s2 (p2's), listed p1 to p3, and gave m1 with its entry c1 and m2 with c2.
func scope(maxMemories int) ingest.Scope {
	return ingest.ScopeOf(llm.ExtractInput{MaxMemories: maxMemories,
		Participants: []llm.Participant{{ID: "p1"}, {ID: "p2"}, {ID: "p3"}},
		Messages: []llm.Message{{ID: "s1", SentAt: "2026-10-03T09:30:00.000Z", Sender: "p1"},
			{ID: "s2", SentAt: "2026-10-03T09:32:00.000Z", Sender: "p2"}},
		Memories: []llm.PriorMemory{{ID: "m1", Calendar: []llm.CalendarHead{{ID: "c1"}}},
			{ID: "m2", Calendar: []llm.CalendarHead{{ID: "c2"}}}},
	})
}

// memory is a valid memory: p1 said s1, of p3.
func memory(change func(*llm.Extracted)) llm.Extracted {
	m := llm.Extracted{Content: "Dinner moved to Friday.", SourceRefIDs: []string{"s1"}, SpeakerRef: "p1",
		SubjectRef: "p3"}
	if change != nil {
		change(&m)
	}
	return m
}

func timed(kind, from, to, zone, source string) llm.CalendarEntry {
	return llm.CalendarEntry{Kind: kind, FromAt: from, ToAt: to, TimeZone: zone, TimeZoneSourceRefID: source}
}

func TestTheContractHoldsWhatTheSchemaCannot(t *testing.T) {
	t.Parallel()
	const at = "2026-10-05T11:00:00.000Z"
	for name, tc := range map[string]struct {
		change func(*llm.Extracted)
		keeps  bool
	}{
		"a memory that keeps it":  {nil, true},
		"blank content":           {func(m *llm.Extracted) { m.Content = " \n" }, false},
		"content past 8 KiB":      {func(m *llm.Extracted) { m.Content = strings.Repeat("明", 2731) }, false},
		"content of 8 KiB":        {func(m *llm.Extracted) { m.Content = strings.Repeat("a", 8<<10) }, true},
		"a source cited twice":    {func(m *llm.Extracted) { m.SourceRefIDs = []string{"s1", "s1"} }, false},
		"a memory replaced twice": {func(m *llm.Extracted) { m.SupersedesIDs = []string{"m1", "m1"} }, false},
		"a real date range": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{{Kind: "date", FromDate: "2028-02-29", ToDate: "2028-03-01"}}
		}, true},
		"a day no calendar has": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{{Kind: "date", FromDate: "2026-02-29", ToDate: "2026-03-01"}}
		}, false},
		"a date range that ends where it starts": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{{Kind: "date", FromDate: "2026-10-05", ToDate: "2026-10-05"}}
		}, false},
		"an instant in a named zone": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{timed("instant", at, at, "Asia/Kuala_Lumpur", "s1")}
		}, true},
		"an instant at an offset": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{timed("instant", at, at, "+08:00", "s1")}
		}, true},
		"an instant that spans time": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{timed("instant", at, "2026-10-05T12:00:00.000Z", "UTC", "s1")}
		}, false},
		"a range that runs backwards": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{timed("range", at, "2026-10-05T10:00:00.000Z", "UTC", "s1")}
		}, false},
		"a zone no database knows": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{timed("instant", at, at, "Mars/Olympus_Mons", "s1")}
		}, false},
		"a zone stated by a message it does not cite": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{timed("instant", at, at, "UTC", "s2")}
		}, false},
		"two entries replacing one": {func(m *llm.Extracted) {
			m.Calendar = []llm.CalendarEntry{{Kind: "cancel", PreviousEntryID: "c1"},
				{Kind: "cancel", PreviousEntryID: "c1"}}
		}, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := ingest.MeetsContract(memory(tc.change)); got != tc.keeps {
				t.Errorf("MeetsContract = %v, want %v", got, tc.keeps)
			}
		})
	}
}

func TestAdmitKeepsOnlyWhatTheCallShowed(t *testing.T) {
	t.Parallel()
	replaces := func(memory, entry string) func(*llm.Extracted) {
		return func(m *llm.Extracted) {
			m.SupersedesIDs = []string{memory}
			m.Calendar = []llm.CalendarEntry{{Kind: "cancel", PreviousEntryID: entry}}
		}
	}
	for name, tc := range map[string]struct {
		memories []llm.Extracted
		max      int
		admitted int
		rejected map[ingest.Reason]int
	}{
		"a valid memory":   {[]llm.Extracted{memory(nil)}, 2, 1, map[ingest.Reason]int{}},
		"a broken shape":   {[]llm.Extracted{memory(func(m *llm.Extracted) { m.Content = "" })}, 2, 0, map[ingest.Reason]int{ingest.InvalidShape: 1}},
		"a message unseen": {[]llm.Extracted{memory(func(m *llm.Extracted) { m.SourceRefIDs = []string{"s3"} })}, 2, 0, map[ingest.Reason]int{ingest.CitationNotAdmitted: 1}},
		"a speaker who sent none of its sources": {[]llm.Extracted{memory(func(m *llm.Extracted) { m.SpeakerRef = "p2" })},
			2, 0, map[ingest.Reason]int{ingest.AttributionNotAdmitted: 1}},
		"a subject never listed": {[]llm.Extracted{memory(func(m *llm.Extracted) { m.SubjectRef = "p9" })}, 2, 0,
			map[ingest.Reason]int{ingest.AttributionNotAdmitted: 1}},
		"a memory never given": {[]llm.Extracted{memory(func(m *llm.Extracted) { m.SupersedesIDs = []string{"m3"} })}, 2, 0,
			map[ingest.Reason]int{ingest.InvalidSupersession: 1}},
		"an entry of a memory it does not supersede": {[]llm.Extracted{memory(replaces("m1", "c2"))}, 2, 0,
			map[ingest.Reason]int{ingest.CalendarNotAdmitted: 1}},
		"an entry another memory already replaced": {[]llm.Extracted{memory(replaces("m1", "c1")),
			memory(replaces("m1", "c1"))}, 2, 1, map[ingest.Reason]int{ingest.CalendarNotAdmitted: 1}},
		"more memories than asked for": {[]llm.Extracted{memory(nil), memory(nil), memory(nil)}, 2, 2,
			map[ingest.Reason]int{ingest.OverLimit: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			admitted, rejected := ingest.Admit(tc.memories, scope(tc.max), map[string]bool{})
			if len(admitted) != tc.admitted || fmt.Sprint(rejected) != fmt.Sprint(tc.rejected) {
				t.Errorf("Admit = %d admitted, %v rejected; want %d, %v", len(admitted), rejected, tc.admitted, tc.rejected)
			}
		})
	}
}

// An admitted memory spans its cited messages' send times, end exclusive.
func TestAnAdmittedMemorySpansItsSources(t *testing.T) {
	t.Parallel()
	both := memory(func(m *llm.Extracted) { m.SourceRefIDs = []string{"s2", "s1"} })
	admitted, _ := ingest.Admit([]llm.Extracted{both}, scope(1), map[string]bool{})
	start, end := time.Date(2026, 10, 3, 9, 30, 0, 0, time.UTC), time.Date(2026, 10, 3, 9, 32, 0, 1e6, time.UTC)
	if len(admitted) != 1 || !admitted[0].SourceStart.Equal(start) || !admitted[0].SourceEnd.Equal(end) {
		t.Errorf("Admit = %+v, want one memory from %v to %v", admitted, start, end)
	}
}
