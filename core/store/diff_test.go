package store

import (
	"fmt"
	"maps"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/golden"
)

// diffGolden holds Diff's cases for the apps' tests, beside the other codec goldens: a line per case, its name, then
// the rows before, the update and the rows after, each an encoded ObserveTimelineResponse in hex, the rows as
// snapshots. WireTests.swift and WireTest.kt apply each update to the rows before with the apps' own Observed and
// expect the rows after, so Diff is held to the code that applies it, not to a copy of it.
const diffGolden = "../../tools/cmd/codegen/testdata/diff.txt"

// makeRow returns a timeline row with a key and text, and the time, status, quote and memory mark every row carries.
func makeRow(key, text string) *corev1.TimelineRow {
	return makeUnquoted(&corev1.TimelineRow{Key: key, Text: text, SentAt: timestamppb.New(time.Unix(1, 0)),
		Status: corev1.MessageStatus_MESSAGE_STATUS_SENT})
}

// makeUnquoted gives r what the core gives a row of text alone that replies to none: no quote, no memory mark, alone in
// its run, and its own line, of its sender and text. A line with no media cannot fail to compose, so buildSummary's
// error is always nil.
func makeUnquoted(r *corev1.TimelineRow) *corev1.TimelineRow {
	r.Summary, _ = buildSummary(r.SenderName, r.FromMe, r.Text, "", false)
	r.Summary.Kind = corev1.RowKind_ROW_KIND_MESSAGE
	r.Quote = &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Empty_{Empty: &corev1.TimelineRow_Quote_Empty{}}}
	r.Memory = corev1.MemoryMark_MEMORY_MARK_NONE
	r.Run = corev1.RunPosition_RUN_POSITION_ALONE
	r.Kind = corev1.RowKind_ROW_KIND_MESSAGE
	return r
}

// completeSummary returns a copy of a case's expected line, or nil for none, with what the case leaves unset as a line
// of a message of text alone gives it.
func completeSummary(s *corev1.MessageSummary) *corev1.MessageSummary {
	s = proto.CloneOf(s)
	if s == nil {
		return nil
	}
	if s.MediaKind == corev1.MediaKind_MEDIA_KIND_UNSPECIFIED {
		s.MediaKind = corev1.MediaKind_MEDIA_KIND_NONE
	}
	if s.Kind == corev1.RowKind_ROW_KIND_UNSPECIFIED {
		s.Kind = corev1.RowKind_ROW_KIND_MESSAGE
	}
	return s
}

// makeRows builds timeline rows from "key" or "key:text" specs, so a test can say a row's content changed.
func makeRows(specs ...string) []*corev1.TimelineRow {
	out := make([]*corev1.TimelineRow, len(specs))
	for i, spec := range specs {
		key, text, _ := strings.Cut(spec, ":")
		out[i] = makeRow(key, text)
	}
	return out
}

// makeRandomRows returns a random list of up to n distinct rows, each with one of two texts.
func makeRandomRows(random *rand.Rand, n int) []*corev1.TimelineRow {
	var out []*corev1.TimelineRow
	for _, i := range random.Perm(n)[:random.IntN(n+1)] {
		out = append(out, makeRow(fmt.Sprint(i), fmt.Sprint(random.IntN(2))))
	}
	return out
}

func listKeys[R corev1.ObservedRow](list []R) []string {
	out := make([]string, len(list))
	for i, row := range list {
		out[i] = row.GetKey()
	}
	return out
}

// describe writes an update's changes as short words, for exact expectations.
func describe(update *corev1.ObserveTimelineResponse) string {
	return describeNamed(update.GetSnapshot(), listKeys(update.GetRows()), update.GetChanges(),
		func(key string) string { return key })
}

// describeNamed writes an update's changes as describe does, from its parts: whether it is a snapshot, its rows'
// keys and its changes, with each key written as name gives it.
func describeNamed(snapshot bool, rowKeys []string, changes []*corev1.RowChange, name func(key string) string) string {
	if snapshot {
		names := make([]string, len(rowKeys))
		for i, key := range rowKeys {
			names[i] = name(key)
		}
		return "snapshot " + strings.Join(names, " ")
	}
	words := make([]string, len(changes))
	for i, change := range changes {
		switch change := change.Change.(type) {
		case *corev1.RowChange_Insert_:
			words[i] = fmt.Sprintf("insert %s after %q", name(rowKeys[change.Insert.Row]), name(change.Insert.AfterKey))
		case *corev1.RowChange_Update_:
			words[i] = "update " + name(rowKeys[change.Update.Row])
		case *corev1.RowChange_Remove_:
			words[i] = "remove " + name(change.Remove.Key)
		case *corev1.RowChange_Move_:
			words[i] = fmt.Sprintf("move %s after %q", name(change.Move.Key), name(change.Move.AfterKey))
		}
	}
	return strings.Join(words, ", ")
}

func compareRows(a, b []*corev1.TimelineRow) bool {
	return slices.EqualFunc(a, b, func(x, y *corev1.TimelineRow) bool { return proto.Equal(x, y) })
}

// diffCases are Diff's named cases: the rows before and after, and the changes it sends, in short words.
var diffCases = map[string]struct {
	before, after []*corev1.TimelineRow
	want          string
}{
	"the same rows":              {makeRows("a", "b", "c"), makeRows("a", "b", "c"), ""},
	"a new last row":             {makeRows("a", "b", "c"), makeRows("a", "b", "c", "d"), `insert d after "c"`},
	"a new first row":            {makeRows("a", "b", "c"), makeRows("z", "a", "b", "c"), `insert z after ""`},
	"a new middle row":           {makeRows("a", "b", "c"), makeRows("a", "x", "b", "c"), `insert x after "a"`},
	"a row that left":            {makeRows("a", "b", "c"), makeRows("a", "c"), "remove b"},
	"a row that changed":         {makeRows("a", "b:sent", "c"), makeRows("a", "b:read", "c"), "update b"},
	"a row that went to the top": {makeRows("a", "b", "c", "d"), makeRows("d", "a", "b", "c"), `move d after ""`},
	"a row that went down":       {makeRows("a", "b", "c", "d"), makeRows("b", "c", "a", "d"), `move a after "c"`},
	"a row that moved and changed": {makeRows("a", "b", "c:old", "d"), makeRows("c:new", "a", "b", "d"),
		`move c after "", update c`},
	"a window that slid by one": {makeRows("a", "b", "c", "d"), makeRows("b", "c", "d", "e"),
		`remove a, insert e after "d"`},
	"changes that outnumber the rows": {makeRows("a", "b", "c"), makeRows("x", "y"), "snapshot x y"},
	"every row gone":                  {makeRows("a", "b"), nil, "snapshot "},
	"a first row":                     {nil, makeRows("a"), `insert a after ""`},
}

func TestDiffSendsTheFewestKeyedChangesThatTurnTheRowsBeforeIntoTheRowsAfter(t *testing.T) {
	t.Parallel()
	for name, tc := range diffCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			update, changed := Diff(tc.before, tc.after, corev1.NewObserveTimelineResponse)
			if got := describe(update); got != tc.want || changed != (tc.want != "") {
				t.Errorf("got %q (changed %v), want %q", got, changed, tc.want)
			}
		})
	}
}

// For any two windows, Diff reports a change exactly when they differ, a snapshot is the rows after, and an update
// moves only the rows outside the largest set that keeps its order. That the update turns the first window into the
// second, the apps' tests prove on the golden's sample.
func TestDiffTurnsAnyRowsIntoAnyOthersWithTheFewestMoves(t *testing.T) {
	t.Parallel()
	random := rand.New(rand.NewPCG(1, 2))
	for range 2000 {
		before, after := makeRandomRows(random, 12), makeRandomRows(random, 12)
		update, changed := Diff(before, after, corev1.NewObserveTimelineResponse)
		if changed == compareRows(before, after) || update.GetSnapshot() && !compareRows(update.GetRows(), after) {
			t.Fatalf("%v to %v: %q (changed %v)", listKeys(before), listKeys(after), describe(update), changed)
		}
		if update.GetSnapshot() {
			continue
		}
		moves := 0
		for _, change := range update.GetChanges() {
			if change.GetMove() != nil {
				moves++
			}
		}
		if want := countFewestMoves(before, after); moves != want {
			t.Fatalf("%v to %v: %d moves, want %d: %q", listKeys(before), listKeys(after), moves, want, describe(update))
		}
	}
}

// The golden holds every named case that changes, and a seeded sample of random windows, as Diff writes them now. A
// change to Diff's output fails here until `go test ./store -update` rewrites the golden, whose diff is reviewed and
// whose cases the apps' tests then apply.
func TestTheGoldenHoldsEachDiffTheAppsApply(t *testing.T) {
	t.Parallel()
	var lines []string
	line := func(name string, before, after []*corev1.TimelineRow) {
		if update, changed := Diff(before, after, corev1.NewObserveTimelineResponse); changed {
			lines = append(lines, strings.Join([]string{name,
				golden.EncodeHex(t, corev1.NewObserveTimelineResponse(true, before, nil)), golden.EncodeHex(t, update),
				golden.EncodeHex(t, corev1.NewObserveTimelineResponse(true, after, nil))}, " "))
		}
	}
	for _, name := range slices.Sorted(maps.Keys(diffCases)) {
		line(strings.ReplaceAll(name, " ", "_"), diffCases[name].before, diffCases[name].after)
	}
	random := rand.New(rand.NewPCG(3, 4))
	for i := range 64 {
		line(fmt.Sprintf("random_%02d", i), makeRandomRows(random, 8), makeRandomRows(random, 8))
	}
	golden.Check(t, diffGolden, []byte(strings.Join(lines, "\n")+"\n"))
}

// countFewestMoves counts the kept rows outside a longest run that keeps its order, by the quadratic method.
func countFewestMoves(before, after []*corev1.TimelineRow) int {
	var order []int
	for _, row := range before {
		if i := slices.IndexFunc(after, func(r *corev1.TimelineRow) bool { return r.Key == row.Key }); i >= 0 {
			order = append(order, i)
		}
	}
	longest := make([]int, len(order))
	best := 0
	for i := range order {
		longest[i] = 1
		for j := range i {
			if order[j] < order[i] {
				longest[i] = max(longest[i], longest[j]+1)
			}
		}
		best = max(best, longest[i])
	}
	return len(order) - best
}
