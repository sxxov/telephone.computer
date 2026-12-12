package store

import (
	"fmt"
	"strings"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// reactStep and unreactStep are the user's reaction of emoji, made at at, and their taking one of emoji back, as the
// outbox keeps them.
func reactStep(emoji string, at int64) reactionStep {
	return reactionStep{kind: corev1.CommandKind_COMMAND_KIND_REACT, emoji: emoji, at: at}
}

func unreactStep(emoji string) reactionStep {
	return reactionStep{kind: corev1.CommandKind_COMMAND_KIND_UNREACT, emoji: emoji}
}

// makeReactionGroup is a message's reaction group of emoji as ListTimelineReactions reads it.
func makeReactionGroup(emoji string, count int64, mine bool, first int64) coredb.ListTimelineReactionsRow {
	return coredb.ListTimelineReactionsRow{SourceID: "m", Emoji: emoji, Count: count, Mine: mine, FirstTs: first}
}

// describeGroups writes groups as "emoji count[*]", the star on the user's.
func describeGroups(groups []coredb.ListTimelineReactionsRow) string {
	described := make([]string, len(groups))
	for i, g := range groups {
		described[i] = fmt.Sprintf("%s%d", g.Emoji, g.Count)
		if g.Mine {
			described[i] += "*"
		}
	}
	return strings.Join(described, " ")
}

// The user's reactions still in the outbox show on the message as the network will leave it: a reaction at once, in
// place of the user's others where the source keeps one reaction of a sender, and one taken back gone at once.
func TestTheUsersReactionsOnTheirWayShowOnTheMessage(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		groups []coredb.ListTimelineReactionsRow
		steps  []reactionStep
		single bool
		want   string
	}{
		"a reaction to a message with none": {steps: []reactionStep{reactStep("👍", 5)}, single: true, want: "👍1*"},
		"a reaction joins others of the same emoji": {groups: []coredb.ListTimelineReactionsRow{makeReactionGroup("👍", 1, false, 1)},
			steps: []reactionStep{reactStep("👍", 5)}, single: true, want: "👍2*"},
		"the second of two quick reactions stands where a sender has one": {
			steps: []reactionStep{reactStep("👍", 5), reactStep("😂", 6)}, single: true, want: "😂1*"},
		"a reaction replaces the user's where a sender has one": {
			groups: []coredb.ListTimelineReactionsRow{makeReactionGroup("❤️", 2, true, 1), makeReactionGroup("👍", 1, false, 2)},
			steps:  []reactionStep{reactStep("👍", 5)}, single: true, want: "👍2* ❤️1"},
		"a reaction joins the user's where a sender has many": {
			groups: []coredb.ListTimelineReactionsRow{makeReactionGroup("❤️", 1, true, 1)},
			steps:  []reactionStep{reactStep("👍", 5)}, want: "❤️1* 👍1*"},
		"a reaction taken back leaves at once": {groups: []coredb.ListTimelineReactionsRow{makeReactionGroup("👍", 1, true, 1)},
			steps: []reactionStep{unreactStep("👍")}, single: true, want: ""},
		"a reaction taken back before the network had it": {
			steps: []reactionStep{reactStep("👍", 5), unreactStep("👍")}, single: true, want: ""},
		"taking back a reaction the user never made changes nothing": {
			groups: []coredb.ListTimelineReactionsRow{makeReactionGroup("👍", 1, false, 1)},
			steps:  []reactionStep{unreactStep("👍")}, single: true, want: "👍1"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := describeGroups(applyReactionSteps(tc.groups, "m", tc.steps, tc.single)); got != tc.want {
				t.Errorf("the message shows %q, want %q", got, tc.want)
			}
		})
	}
}
