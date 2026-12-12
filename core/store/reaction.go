package store

import (
	"cmp"
	"context"
	"slices"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// reactionStep is one of the user's reaction commands still in the outbox, as the timeline draws it: a reaction of an
// emoji, made at at, or the taking back of one.
type reactionStep struct {
	kind  corev1.CommandKind
	emoji string
	at    int64
}

// readReactionSteps returns the user's reaction commands still in the outbox in a chat, by the message they are to, in
// the order the user made them, and whether the chat's source keeps one reaction of a sender to a message.
func readReactionSteps(ctx context.Context, q *coredb.Queries, chatKey string) (
	map[string][]reactionStep, bool, error,
) {
	commands, err := q.ListTimelineReactionCommands(ctx, coredb.ListTimelineReactionCommandsParams{ChatKey: chatKey,
		React: corev1.CommandKind_COMMAND_KIND_REACT, Unreact: corev1.CommandKind_COMMAND_KIND_UNREACT})
	if err != nil || len(commands) == 0 {
		return nil, false, err
	}
	steps := make(map[string][]reactionStep)
	for _, command := range commands {
		steps[command.Message] = append(steps[command.Message],
			reactionStep{kind: command.Kind, emoji: command.Emoji, at: command.At})
	}
	return steps, commands[0].ReactionCount == 1, nil
}

// applyReactionSteps returns a message's reaction groups as the user's commands still in the outbox leave them, so a
// reaction shows at the tap and one taken back leaves at once: a reaction adds the user's emoji, replacing their others
// where the source keeps one reaction of a sender (single), and taking one back removes it. The groups keep
// ListTimelineReactions' order.
func applyReactionSteps(groups []coredb.ListTimelineReactionsRow, message string,
	steps []reactionStep, single bool,
) []coredb.ListTimelineReactionsRow {
	shown := make(map[string]bool)
	for _, group := range groups {
		if group.Mine {
			shown[group.Emoji] = true
		}
	}
	firstAt := make(map[string]int64)
	for _, step := range steps {
		if step.kind == corev1.CommandKind_COMMAND_KIND_UNREACT {
			delete(shown, step.emoji)
			continue
		}
		if single {
			clear(shown)
		}
		shown[step.emoji] = true
		if _, ok := firstAt[step.emoji]; !ok {
			firstAt[step.emoji] = step.at
		}
	}
	applied := make([]coredb.ListTimelineReactionsRow, 0, len(groups)+len(shown))
	for _, group := range groups {
		switch {
		case group.Mine && !shown[group.Emoji]:
			group.Count, group.Mine = group.Count-1, false
		case !group.Mine && shown[group.Emoji]:
			group.Count, group.Mine = group.Count+1, true
		}
		delete(shown, group.Emoji)
		if group.Count > 0 {
			applied = append(applied, group)
		}
	}
	for emoji := range shown {
		applied = append(applied, coredb.ListTimelineReactionsRow{SourceID: message, Emoji: emoji, Count: 1, Mine: true,
			FirstTs: firstAt[emoji]})
	}
	slices.SortStableFunc(applied, func(a, b coredb.ListTimelineReactionsRow) int {
		return cmp.Or(cmp.Compare(b.Count, a.Count), cmp.Compare(a.FirstTs, b.FirstTs), cmp.Compare(a.Emoji, b.Emoji))
	})
	return applied
}
