package llm

import (
	"fmt"
	"strings"
	"testing"
)

// callScope is a call that showed s1 (p1's) and s2 (p2's), listed p1 to p3, and gave m1 with its entry c1 and m2 with
// c2.
func callScope(maxMemories int) admitScope {
	return buildAdmitScope(ExtractInput{MaxMemories: maxMemories,
		Participants: []ExtractParticipant{{ID: "p1"}, {ID: "p2"}, {ID: "p3"}},
		Messages: []ExtractMessage{{ID: "s1", SentAt: "2026-10-03T09:30:00.000Z", Sender: "p1"},
			{ID: "s2", SentAt: "2026-10-03T09:32:00.000Z", Sender: "p2"}},
		Memories: []ExtractPriorMemory{{ID: "m1", Calendar: []CalendarHead{{ID: "c1"}}},
			{ID: "m2", Calendar: []CalendarHead{{ID: "c2"}}}},
	})
}

// makeMemory returns a valid memory, p1 said s1 of p3, as an answer of 200 bytes wrote it.
func makeMemory(change func(*writtenAnswer)) writtenAnswer {
	m := writtenAnswer{ExtractMemory: ExtractMemory{Content: "Dinner moved to Friday.", SourceRefIDs: []string{"s1"}, SpeakerRef: "p1",
		SubjectRef: "p3"}, bytes: 200}
	if change != nil {
		change(&m)
	}
	return m
}

func makeEntry(kind CalendarKind, from, to, zone, source string) CalendarEntry {
	return CalendarEntry{Kind: kind, FromAt: from, ToAt: to, TimeZone: zone, TimeZoneSourceRefID: source}
}

func TestTheContractHoldsWhatTheSchemaCannot(t *testing.T) {
	t.Parallel()
	const at = "2026-10-05T11:00:00.000Z"
	for name, tc := range map[string]struct {
		change func(*writtenAnswer)
		keeps  bool
	}{
		"a memory that keeps it":  {nil, true},
		"blank content":           {func(m *writtenAnswer) { m.Content = " \n" }, false},
		"content past 8 KiB":      {func(m *writtenAnswer) { m.Content = strings.Repeat("明", 2731) }, false},
		"content of 8 KiB":        {func(m *writtenAnswer) { m.Content = strings.Repeat("a", 8<<10) }, true},
		"a source cited twice":    {func(m *writtenAnswer) { m.SourceRefIDs = []string{"s1", "s1"} }, false},
		"a memory replaced twice": {func(m *writtenAnswer) { m.SupersedesIDs = []string{"m1", "m1"} }, false},
		"JSON of 64 KiB":          {func(m *writtenAnswer) { m.bytes = 64 << 10 }, true},
		"JSON past 64 KiB":        {func(m *writtenAnswer) { m.bytes = 64<<10 + 1 }, false},
		"a real date range": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{{Kind: CalendarDate, FromDate: "2028-02-29", ToDate: "2028-03-01"}}
		}, true},
		"a day no calendar has": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{{Kind: CalendarDate, FromDate: "2026-02-29", ToDate: "2026-03-01"}}
		}, false},
		"a date range that ends where it starts": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{{Kind: CalendarDate, FromDate: "2026-10-05", ToDate: "2026-10-05"}}
		}, false},
		"an instant in a named zone": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{makeEntry(CalendarInstant, at, at, "Asia/Kuala_Lumpur", "s1")}
		}, true},
		"an instant at an offset": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{makeEntry(CalendarInstant, at, at, "+08:00", "s1")}
		}, true},
		"an instant that spans time": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{makeEntry(CalendarInstant, at, "2026-10-05T12:00:00.000Z", "UTC", "s1")}
		}, false},
		"a range that runs backwards": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{makeEntry(CalendarRange, at, "2026-10-05T10:00:00.000Z", "UTC", "s1")}
		}, false},
		"a zone no database knows": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{makeEntry(CalendarInstant, at, at, "Mars/Olympus_Mons", "s1")}
		}, false},
		"a zone stated by a message it does not cite": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{makeEntry(CalendarInstant, at, at, "UTC", "s2")}
		}, false},
		"two entries replacing one": {func(m *writtenAnswer) {
			m.Calendar = []CalendarEntry{{Kind: CalendarCancel, PreviousEntryID: "c1"}, {Kind: CalendarCancel, PreviousEntryID: "c1"}}
		}, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := meetsContract(makeMemory(tc.change)); got != tc.keeps {
				t.Errorf("meetsContract = %v, want %v", got, tc.keeps)
			}
		})
	}
}

// Each memory is checked on its own: one that fails is dropped with its reason, in the answer's order, and the
// others stand.
func TestAdmitKeepsOnlyWhatTheCallShowed(t *testing.T) {
	t.Parallel()
	replaces := func(memory, entry string) func(*writtenAnswer) {
		return func(m *writtenAnswer) {
			m.SupersedesIDs = []string{memory}
			m.Calendar = []CalendarEntry{{Kind: CalendarCancel, PreviousEntryID: entry}}
		}
	}
	for name, tc := range map[string]struct {
		answer   []writtenAnswer
		max      int
		admitted int
		dropped  []AdmitReason
	}{
		"a valid memory":   {[]writtenAnswer{makeMemory(nil)}, 2, 1, nil},
		"a broken shape":   {[]writtenAnswer{makeMemory(func(m *writtenAnswer) { m.Content = "" })}, 2, 0, []AdmitReason{InvalidShape}},
		"a message unseen": {[]writtenAnswer{makeMemory(func(m *writtenAnswer) { m.SourceRefIDs = []string{"s3"} })}, 2, 0, []AdmitReason{CitationNotAdmitted}},
		"a speaker who sent none of its sources": {[]writtenAnswer{makeMemory(func(m *writtenAnswer) { m.SpeakerRef = "p2" })}, 2, 0,
			[]AdmitReason{AttributionNotAdmitted}},
		"a subject never listed": {[]writtenAnswer{makeMemory(func(m *writtenAnswer) { m.SubjectRef = "p9" })}, 2, 0,
			[]AdmitReason{AttributionNotAdmitted}},
		"a memory never given": {[]writtenAnswer{makeMemory(func(m *writtenAnswer) { m.SupersedesIDs = []string{"m3"} })}, 2, 0,
			[]AdmitReason{InvalidSupersession}},
		"an entry no memory has": {[]writtenAnswer{makeMemory(replaces("m1", "c9"))}, 2, 0, []AdmitReason{CalendarNotAdmitted}},
		"an entry of a memory it does not supersede": {[]writtenAnswer{makeMemory(replaces("m1", "c2"))}, 2, 0,
			[]AdmitReason{CalendarNotAdmitted}},
		"an entry another memory already replaced": {[]writtenAnswer{makeMemory(replaces("m1", "c1")),
			makeMemory(replaces("m1", "c1"))}, 2, 1, []AdmitReason{CalendarNotAdmitted}},
		"more memories than asked for": {[]writtenAnswer{makeMemory(nil), makeMemory(nil), makeMemory(nil)}, 2, 2, []AdmitReason{OverLimit}},
		"a broken one among valid ones": {[]writtenAnswer{makeMemory(nil), makeMemory(func(m *writtenAnswer) { m.SpeakerRef = "p9" }),
			makeMemory(func(m *writtenAnswer) { m.SourceRefIDs = []string{"s9"} }), makeMemory(nil)}, 3, 2,
			[]AdmitReason{AttributionNotAdmitted, CitationNotAdmitted}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			out := admitMemories(tc.answer, callScope(tc.max))
			var dropped []AdmitReason
			for _, d := range out.Dropped {
				dropped = append(dropped, d.Reason)
			}
			if len(out.Memories) != tc.admitted || fmt.Sprint(dropped) != fmt.Sprint(tc.dropped) {
				t.Errorf("admitMemories = %d admitted, %v dropped; want %d, %v", len(out.Memories), dropped, tc.admitted,
					tc.dropped)
			}
		})
	}
}
