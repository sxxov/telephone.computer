package ingest

import (
	"slices"
	"strconv"
	"testing"
	"time"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// makeIncoming returns n window messages from a, the first after the context bundle's one.
func makeIncoming(n int) []foldedMessage {
	out := []foldedMessage{{id: "c0", sender: "a", text: sensitive.NewText("are you free?"), context: true}}
	for i := range n {
		out = append(out, foldedMessage{id: "m" + strconv.Itoa(i), sender: "a", sentAt: time.Unix(int64(i), 0),
			text: sensitive.NewText("hi " + strconv.Itoa(i))})
	}
	return append(out, foldedMessage{id: "me", sender: "b", text: sensitive.NewText("ok")})
}

// A context message is read and never classified; the owner, named, is listed; a window past a call's targets
// takes another call, which repeats the eight messages before it.
func TestReplyabilityCallsReadTheContextAndSplitByTargets(t *testing.T) {
	t.Parallel()
	w := Window{Names: map[string]sensitive.Text{"b": sensitive.NewText("Daniel")}, Self: []string{"b"}}
	owner := func(p llm.ExtractParticipant) bool {
		return p.ID == "p2" && p.Self && sensitive.RevealText(p.Name) == "Daniel"
	}
	for name, tc := range map[string]struct {
		messages []foldedMessage
		// targets and messages per call
		targets, shown []int
	}{
		"one call":           {makeIncoming(3), []int{3}, []int{5}},
		"two calls past 100": {makeIncoming(150), []int{100, 50}, []int{101, 59}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			entries, owners, _ := listReplyEntries(w, tc.messages)
			var targets, shown []int
			var first llm.ClassifyInput
			for i, s := range splitSpans(entries, owners) {
				input, _ := buildClassifyInput(entries, owners, s)
				if i == 0 {
					first = input
				}
				targets, shown = append(targets, len(input.Targets)), append(shown, len(input.Messages))
			}
			if !slices.Equal(targets, tc.targets) || !slices.Equal(shown, tc.shown) {
				t.Errorf("calls of %v targets and %v messages, want %v and %v", targets, shown, tc.targets, tc.shown)
			}
			if first.Targets[0] != "s2" || first.Messages[0].ID != "s1" ||
				!slices.ContainsFunc(first.Participants, owner) {
				t.Errorf("first call %+v, want s1 read as context, s2 first classified, and the owner listed", first)
			}
		})
	}
}
