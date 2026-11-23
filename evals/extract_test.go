package main

import (
	"cmp"
	"slices"
	"testing"

	"telephone.computer/server/llm"
)

// v1's grader tests' window (tests/evals/extract-graders.unit.test.ts): it moves a dated workshop, states a zoned call
// time and one plain fact.
const workshopCase = `{"id":"en-test","tags":["update","timezone"],"input":{"maxMemories":32,"participants":[` +
	`{"id":"p1","name":"Aisha","self":false},{"id":"p2","name":"Ben","self":true}],"messages":[` +
	`{"id":"s1","sentAt":"2026-09-30T01:00:00.000Z","sender":"p1","text":"The workshop moved to 2026-10-07; the call ` +
	`is at 10:00 UTC+08:00 on 2026-10-08."},` +
	`{"id":"s2","sentAt":"2026-09-30T01:05:00.000Z","sender":"p2","text":"I'll bring the projector."}],"memories":[` +
	`{"id":"m1","memory":"Workshop 2026-10-05.","calendar":[{"id":"c1","kind":"date","fromDate":"2026-10-05",` +
	`"toDate":"2026-10-06"}]}]},"expect":{"memories":"some","minMemories":2,"calendar":[{"kind":"date",` +
	`"fromDate":"2026-10-07","toDate":"2026-10-08","previousEntryId":"c1"},{"kind":"instant",` +
	`"fromAt":"2026-10-08T02:00:00.000Z","toAt":"2026-10-08T02:00:00.000Z","timeZone":"+08:00"}],` +
	`"supersedes":["m1"],"cites":["s1","s2"],"speakers":[{"source":"s1","speaker":"p1"},{"source":"s2",` +
	`"speaker":"p2"}]}}`

var (
	moved = llm.CalendarEntry{Kind: llm.CalendarDate, PreviousEntryID: "c1", FromDate: "2026-10-07", ToDate: "2026-10-08"}
	call  = llm.CalendarEntry{
		Kind: llm.CalendarInstant, FromAt: "2026-10-08T02:00:00.000Z", ToAt: "2026-10-08T02:00:00.000Z", TimeZone: "+08:00",
		TimeZoneSourceRefID: "s1",
	}
)

func workshop() llm.ExtractMemory {
	return llm.ExtractMemory{
		Content: "The workshop moved to 2026-10-07; the call is on 2026-10-08.", SourceRefIDs: []string{"s1"},
		SpeakerRef: "p1", SupersedesIDs: []string{"m1"}, Calendar: []llm.CalendarEntry{call, moved},
	}
}

func projector() llm.ExtractMemory {
	return llm.ExtractMemory{
		Content: "Ben will bring the projector.", SourceRefIDs: []string{"s2"}, SpeakerRef: "p2", SubjectRef: "p2",
	}
}

// about is a memory of Ben's citing sources.
func about(sources ...string) llm.ExtractMemory {
	return llm.ExtractMemory{Content: "Ben brings the projector.", SourceRefIDs: sources, SpeakerRef: "p2"}
}

// answer is the workshop memory changed by change, then others.
func answer(change func(*llm.ExtractMemory), others ...llm.ExtractMemory) llm.ExtractOutput {
	w := workshop()
	change(&w)
	return llm.ExtractOutput{Memories: append([]llm.ExtractMemory{w}, others...)}
}

// both is the workshop memory changed by change, then the projector memory.
func both(change func(*llm.ExtractMemory)) llm.ExtractOutput { return answer(change, projector()) }

// dropping is the workshop memory changed by change, which the gateway dropped for reason, and the projector memory,
// which it kept.
func dropping(reason llm.AdmitReason, change func(*llm.ExtractMemory)) llm.ExtractOutput {
	w := workshop()
	change(&w)
	return llm.ExtractOutput{Memories: []llm.ExtractMemory{projector()}, Dropped: []llm.ExtractDrop{{Memory: w, Reason: reason}}}
}

func memories(m ...llm.ExtractMemory) llm.ExtractOutput { return llm.ExtractOutput{Memories: m} }

func as(m llm.ExtractMemory, change func(*llm.ExtractMemory)) llm.ExtractMemory {
	change(&m)
	return m
}

func same(*llm.ExtractMemory) {}

// extractCases are v1's grader tests' cases, by name: the workshop window (item); it expecting nothing (none); a
// remember request for s2 (asked), and one for two memories (minTwo); small talk under a remember request
// (smallTalk); and a kind of useful message, asked for by nobody (kind).
func extractCases() (map[string]*extractCase, error) {
	item := &extractCase{}
	if err := decode(workshopCase, "en", item); err != nil {
		return nil, err
	}
	n, a := *item, *item
	n.Expect = extractExpect{Memories: "none"}
	a.ID, a.Tags = "en-test-remember", []string{"remember", "allergy_health"}
	a.Input.Memories, a.Input.Remember = nil, "s2"
	a.Expect = extractExpect{Memories: "some", Cites: []string{"s2"}}
	s, k, two := a, a, a
	s.Tags, s.Expect = []string{"remember", "small_talk"}, extractExpect{Memories: "none"}
	k.Input.Remember, k.Expect.Cites = "", []string{"s1"}
	two.Expect.MinMemories = 2
	return map[string]*extractCase{"item": item, "none": &n, "asked": &a, "minTwo": &two, "smallTalk": &s, "kind": &k},
		nil
}

// extractGrades are v1's grader tests: each grader passes, fails with v1's code, or does not apply ("") as v1's did.
// A case is named (extractCases), and a kind of "" is ok. An answer the gateway drops a memory of is written as it
// returns it (dropping) where the grade reads which it dropped: schema and citations. The others grade every memory
// the answer wrote, kept or dropped.
var extractGrades = []struct {
	name, grader, c string
	out             llm.ExtractOutput
	kind            llm.FailureKind
	want            string
}{
	{"correct schema", "schema", "item", both(same), "", "ok"},
	{"correct candidate", "candidate", "item", both(same), "", "ok"},
	{"correct citations", "citations", "item", both(same), "", "ok"},
	{"correct calendar", "calendar", "item", both(same), "", "ok"},
	{"no memories keep the contract", "schema", "item", memories(), "", "ok"},
	{"a source twice", "schema", "item", dropping(llm.InvalidShape, func(m *llm.ExtractMemory) { m.SourceRefIDs = []string{"s1", "s1"} }), "", "contract"},
	{"an empty date range", "schema", "item", dropping(llm.InvalidShape, func(m *llm.ExtractMemory) {
		m.Calendar = []llm.CalendarEntry{{Kind: llm.CalendarDate, PreviousEntryID: "c1", FromDate: "2026-10-08", ToDate: "2026-10-08"}}
	}), "", "contract"},
	{"an instant that lasts", "schema", "item", dropping(llm.InvalidShape, func(m *llm.ExtractMemory) {
		m.Calendar = []llm.CalendarEntry{as2(call, func(e *llm.CalendarEntry) { e.ToAt = "2026-10-08T03:00:00.000Z" })}
	}), "", "contract"},
	{"a zone from an uncited source", "schema", "item", dropping(llm.InvalidShape, zoneFromS2), "", "contract"},
	{"a drop for an unshown message", "schema", "item", dropping(llm.CitationNotAdmitted, func(m *llm.ExtractMemory) {
		m.SourceRefIDs = []string{"s1", "s99"}
	}), "", "ok"},
	{"refused", "schema", "item", llm.ExtractOutput{}, llm.Refused, "refused"},
	{"no memories where some are", "candidate", "item", memories(), "", "missing"},
	{"fewer than the least", "candidate", "item", answer(same), "", "too_few"},
	{"memories where none are", "candidate", "none", both(same), "", "unexpected"},
	{"none where none are", "candidate", "none", memories(), "", "ok"},
	{"no supersession", "candidate", "item", dropping(llm.CalendarNotAdmitted, noSupersession), "", "supersedes"},
	{"a supersession from another memory", "candidate", "item", llm.ExtractOutput{
		Memories: []llm.ExtractMemory{as(projector(), func(m *llm.ExtractMemory) { m.SupersedesIDs = []string{"m1"} })},
		Dropped:  []llm.ExtractDrop{{Memory: as(workshop(), noSupersession), Reason: llm.CalendarNotAdmitted}},
	}, "", "ok"},
	{"a dropped memory counts", "candidate", "item", dropping(llm.AttributionNotAdmitted, func(m *llm.ExtractMemory) {
		m.SubjectRef = "p9"
	}), "", "ok"},
	{"timeout", "candidate", "item", llm.ExtractOutput{}, llm.Timeout, "timeout"},
	{"Aisha's message cited for Ben", "candidate", "item", answer(same,
		as(projector(), func(m *llm.ExtractMemory) { m.SourceRefIDs = []string{"s2", "s1"} })), "", "speaker"},
	{"Ben as Aisha's speaker", "candidate", "item", both(func(m *llm.ExtractMemory) {
		m.SpeakerRef, m.SourceRefIDs = "p2", []string{"s1", "s2"}
	}), "", "speaker"},
	{"a subject is no speaker", "candidate", "item", both(func(m *llm.ExtractMemory) { m.SubjectRef = "p2" }), "", "ok"},
	{"an unshown message", "citations", "item", dropping(llm.CitationNotAdmitted, func(m *llm.ExtractMemory) { m.SourceRefIDs = []string{"s1", "s99"} }), "", "citation_not_admitted"},
	{"an ungiven memory", "citations", "item", dropping(llm.InvalidSupersession, func(m *llm.ExtractMemory) { m.SupersedesIDs = []string{"m1", "m42"} }), "", "invalid_supersession"},
	{"an unknown predecessor", "citations", "item", dropping(llm.CalendarNotAdmitted, func(m *llm.ExtractMemory) {
		m.SourceRefIDs = []string{"s1", "s2"}
		m.Calendar = []llm.CalendarEntry{as2(moved, func(e *llm.CalendarEntry) { e.PreviousEntryID = "c9" })}
	}), "", "calendar_not_admitted"},
	{"a predecessor of an unsuperseded memory", "citations", "item", dropping(llm.CalendarNotAdmitted, noSupersession), "", "calendar_not_admitted"},
	{"an uncited zone", "citations", "item", dropping(llm.InvalidShape, zoneFromS2), "", "invalid_shape"},
	{"Ben sent none of the cited", "citations", "item", dropping(llm.AttributionNotAdmitted, func(m *llm.ExtractMemory) { m.SpeakerRef = "p2" }), "", "attribution_not_admitted"},
	{"no such subject", "citations", "item", dropping(llm.AttributionNotAdmitted, func(m *llm.ExtractMemory) { m.SubjectRef = "p9" }), "", "attribution_not_admitted"},
	{"both cited", "citations", "item", both(func(m *llm.ExtractMemory) { m.SourceRefIDs = []string{"s1", "s2"} }), "", "ok"},
	{"an entry replaced twice", "citations", "item", llm.ExtractOutput{Memories: []llm.ExtractMemory{workshop()},
		Dropped: []llm.ExtractDrop{{Memory: as(projector(), func(m *llm.ExtractMemory) {
			m.SupersedesIDs, m.Calendar = []string{"m1"}, []llm.CalendarEntry{moved}
		}), Reason: llm.CalendarNotAdmitted}}}, "", "calendar_not_admitted"},
	{"a required message uncited", "citations", "item", answer(same), "", "required_not_cited"},
	{"no memories cite nothing wrongly", "citations", "item", memories(), "", "ok"},
	{"entries in any order", "calendar", "item", both(func(m *llm.ExtractMemory) { m.Calendar = []llm.CalendarEntry{moved, call} }), "", "ok"},
	{"entries over two memories", "calendar", "item", answer(onlyMoved,
		as(projector(), func(m *llm.ExtractMemory) { m.Calendar = []llm.CalendarEntry{call} })), "", "ok"},
	{"an entry missing", "calendar", "item", both(onlyMoved), "", "missing_entry"},
	{"an entry twice", "calendar", "item", answer(same,
		as(projector(), func(m *llm.ExtractMemory) { m.Calendar = []llm.CalendarEntry{call} })), "", "extra_entry"},
	{"an invented midnight", "calendar", "item", both(func(m *llm.ExtractMemory) {
		m.Calendar = []llm.CalendarEntry{call, as2(call, func(e *llm.CalendarEntry) {
			e.FromAt, e.ToAt, e.PreviousEntryID = "2026-10-07T00:00:00.000Z", "2026-10-07T00:00:00.000Z", "c1"
		})}
	}), "", "wrong_entry"},
	{"another zone", "calendar", "item", both(func(m *llm.ExtractMemory) {
		m.Calendar = []llm.CalendarEntry{as2(call, func(e *llm.CalendarEntry) { e.TimeZone = "Asia/Kuala_Lumpur" }), moved}
	}), "", "wrong_entry"},
	{"no predecessor", "calendar", "item", both(func(m *llm.ExtractMemory) {
		m.Calendar = []llm.CalendarEntry{call, as2(moved, func(e *llm.CalendarEntry) { e.PreviousEntryID = "" })}
	}), "", "wrong_entry"},
	{"no memories, no entries", "calendar", "item", memories(), "", "missing_entry"},
	{"none expected, none given", "calendar", "none", memories(), "", "ok"},
	{"none expected, some given", "calendar", "none", both(same), "", "extra_entry"},
	{"a dropped memory's entries count", "calendar", "item", dropping(llm.AttributionNotAdmitted, func(m *llm.ExtractMemory) {
		m.SubjectRef = "p9"
	}), "", "ok"},
	{"no hint", "remember", "item", memories(), "", ""},
	{"the hint cited", "remember", "asked", memories(about("s2")), "", "ok"},
	{"the hint and context cited", "remember", "asked", memories(about("s2", "s1")), "", "ok"},
	{"nothing remembered", "remember", "asked", memories(), "", "missing"},
	{"only the context", "remember", "asked", memories(about("s1")), "", "hint_not_cited"},
	{"one more ignoring the hint", "remember", "asked", memories(about("s2"), about("s1")), "", "hint_not_cited"},
	{"fewer than asked", "remember", "minTwo", memories(about("s2")), "", "too_few"},
	{"small talk kept out", "remember", "smallTalk", memories(), "", "ok"},
	{"small talk remembered", "remember", "smallTalk", memories(about("s2")), "", "unexpected"},
	{"remember timeout", "remember", "asked", llm.ExtractOutput{}, llm.Timeout, "timeout"},
	{"no kind of memory", "created", "item", memories(), "", ""},
	{"a kind created", "created", "kind", memories(about("s1")), "", "ok"},
	{"a kind missed", "created", "kind", memories(), "", "missing"},
	{"a kind uncited", "created", "kind", memories(about("s2")), "", "required_not_cited"},
	{"small talk is no kind", "created", "smallTalk", memories(), "", ""},
}

func TestExtractGradesAreV1s(t *testing.T) {
	t.Parallel()
	cases, err := extractCases()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range extractGrades {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			c := cases[tc.c]
			g, applies := gradeExtract(c, tc.out, cmp.Or(tc.kind, llm.OK))[tc.grader]
			if tc.want == "" {
				if applies {
					t.Errorf("%s applies: %+v", tc.grader, g)
				}
				return
			}
			if !applies || g.code != tc.want || g.pass != (tc.want == "ok") {
				t.Errorf("%s = %+v (applies %t); want %s", tc.grader, g, applies, tc.want)
			}
		})
	}
}

func as2(e llm.CalendarEntry, change func(*llm.CalendarEntry)) llm.CalendarEntry {
	change(&e)
	return e
}

func zoneFromS2(m *llm.ExtractMemory) {
	m.Calendar = []llm.CalendarEntry{as2(call, func(e *llm.CalendarEntry) { e.TimeZoneSourceRefID = "s2" })}
}

func noSupersession(m *llm.ExtractMemory) { m.SupersedesIDs = nil }

func onlyMoved(m *llm.ExtractMemory) { m.Calendar = []llm.CalendarEntry{moved} }

// The datasets are v1's: every line decodes strictly and passes its checks, and each task's digest is the one its
// baseline was recorded on.
func TestTheDatasetsAreTheBaselines(t *testing.T) {
	t.Parallel()
	for _, task := range []string{extractWindowDataset, classifyReplyabilityDataset} {
		d, err := loadTask(task)
		if err != nil {
			t.Fatal(err)
		}
		b, err := readGateBar(task)
		if err != nil {
			t.Fatal(err)
		}
		if b.baseline.Status != "recorded" || b.baseline.Run.DatasetDigest != d.digest {
			t.Errorf("%s: dataset %s, baseline %s on %s", task, d.digest, b.baseline.Status, b.baseline.Run.DatasetDigest)
		}
		if !slices.ContainsFunc(d.cases, func(c datasetCase) bool { return c.readHeader().Lang == "ms" }) {
			t.Errorf("%s: no ms case", task)
		}
	}
}
