package bridge

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
)

// errUnnamedReaction is a reaction bridgev2 handled that it named no reaction event for: it does with
// outgoing_message_re_id set.
var errUnnamedReaction = errors.New("bridgev2 named no reaction for a reaction the network took")

// storedReaction is what the outbox keeps, in a command's event, of the user's reaction to a part or of their taking
// one back: the part, by the message and part ids its row holds, the emoji, and when, in Unix milliseconds. Taking one
// back names the row it takes back by its sender and emoji id once it is handed over (takeReaction), as the reaction
// it takes back may still be on its way when the user takes it back. The timeline reads the first fields in SQL
// (store's ListTimelineReactionCommands).
type storedReaction struct {
	Message string `json:"message"`
	Part    string `json:"part"`
	Emoji   string `json:"emoji"`
	At      int64  `json:"at"`
	Sender  string `json:"sender,omitempty"`
	EmojiID string `json:"emoji_id,omitempty"`
}

// claimReaction claims a reaction command of kind in chat, pending, or waiting where a send would wait
// (decideOutboxClaimState), and starts the chat's worker for a pending one. Its command id is the id of the event it
// is handed over as, which bridgev2's status names.
func (c *Connector) claimReaction(ctx context.Context, what string, chat int64, kind corev1.CommandKind,
	reaction storedReaction,
) error {
	stored, err := json.Marshal(reaction)
	if err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}
	var login networkid.UserLoginID
	var status corev1.MessageStatus
	c.workers.Lock()
	defer c.workers.Unlock()
	if err := c.write(ctx, what, func(q *coredb.Queries) error {
		if status, login, err = c.decideOutboxClaimState(ctx, q, chat); err != nil {
			return err
		}
		return q.ClaimReaction(ctx, coredb.ClaimReactionParams{CommandID: string(generateUnkeyedEventID()),
			ChatID: chat, Kind: kind, Event: string(stored), State: status})
	}); err != nil {
		return err
	}
	if pending, _ := store.ReadOutboxStatuses(); status == pending {
		c.startChatWorker(chat, login)
	}
	return nil
}

// takeReaction returns the reaction command next to hand over, and whether there is a reaction to hand over: false for
// a taking back that finds no reaction of the user's with its emoji to take back, as none reached the network, which
// sendReaction lets go. A taking back names the row it finds, as the network keys it, in its event, for its outcome to
// delete.
func takeReaction(ctx context.Context, q *coredb.Queries, chat int64, next coredb.FindNextChatCommandRow) (
	storedReaction, bool, error,
) {
	var reaction storedReaction
	if err := json.Unmarshal([]byte(next.Event), &reaction); err != nil {
		return reaction, false, err
	}
	if next.Kind != corev1.CommandKind_COMMAND_KIND_UNREACT {
		return reaction, true, nil
	}
	own, err := q.FindOwnReaction(ctx, coredb.FindOwnReactionParams{ChatID: chat, SourceID: reaction.Message,
		Emoji: reaction.Emoji})
	if errors.Is(err, sql.ErrNoRows) {
		return reaction, false, nil
	} else if err != nil {
		return reaction, false, err
	}
	reaction.Sender, reaction.EmojiID = own.Sender, own.EmojiID
	stored, err := json.Marshal(reaction)
	if err != nil {
		return reaction, false, err
	}
	return reaction, true, q.WriteCommandEvent(ctx, coredb.WriteCommandEventParams{Event: string(stored),
		CommandID: next.CommandID})
}

// sendReaction hands a reaction command over as the Matrix event a client sends for it, under its command id: the
// reaction to its part's event, or the redaction of the event bridgev2 keeps the reaction under. Its outcome is written
// when its status comes (writeReactionOutcome). One bridgev2 took no action on is let go, and the timeline stops
// drawing it; one cut off waits for the next wake, as handing it over again is harmless. A taking back with nothing to
// take back goes without a hand-over.
func (c *Connector) sendReaction(ctx context.Context, chat int64, command workerCommand, attempt *workerAttempt,
) workerSendResult {
	if command.nothingToTakeBack {
		return c.releaseTakingBack(ctx, command.id)
	}
	reaction := command.reaction
	evt := &event.Event{ID: id.EventID(command.id), RoomID: formatChatRoomID(chat), Timestamp: reaction.At}
	if command.kind == corev1.CommandKind_COMMAND_KIND_REACT {
		evt.Type = event.EventReaction
		evt.Content.Parsed = &event.ReactionEventContent{RelatesTo: event.RelatesTo{Type: event.RelAnnotation,
			EventID: OutboxPart{Message: reaction.Message, Part: reaction.Part}.formatEventID(chat), Key: reaction.Emoji}}
	} else {
		evt.Type = event.EventRedaction
		evt.Redacts = formatReactionEventID(chat, networkid.MessageID(reaction.Message), networkid.PartID(reaction.Part),
			networkid.UserID(reaction.Sender), networkid.EmojiID(reaction.EmojiID))
		evt.Content.Parsed = &event.RedactionEventContent{Redacts: evt.Redacts}
	}
	result, refused, cause := c.awaitWorkerHandOver(ctx, evt, attempt)
	if !refused && result != workerSendInterrupted {
		return result
	}
	ctx = context.WithoutCancel(ctx)
	err := c.write(ctx, "settle reaction", func(q *coredb.Queries) error {
		if refused {
			return q.ReleaseCommand(ctx, command.id)
		}
		pending, waiting := store.ReadOutboxStatuses()
		return q.WaitCommand(ctx, coredb.WaitCommandParams{Waiting: waiting, CommandID: command.id, Pending: pending})
	})
	if cause != nil {
		c.log.ErrorContext(ctx, "a reaction did not reach the network", logging.Attr.LogErrClass(cause))
	}
	if err != nil {
		c.log.ErrorContext(ctx, "a reaction's hand-over could not be settled", logging.Attr.LogErrClass(err))
		return workerSendUnrecorded
	}
	return workerSendSettled
}

// releaseTakingBack lets go the user's taking back of a reaction that never reached the network. It erases, as the
// taking back of one that did does (writeReactionOutcome's caller): the user took the emoji back, so neither its
// command nor the refused reaction's stays in the WAL. A separate transaction from the hand-over's, so the WAL's
// truncation runs outside the workers' lock; a kill between the two leaves the command for the next wake to let go.
func (c *Connector) releaseTakingBack(ctx context.Context, command string) workerSendResult {
	ctx = context.WithoutCancel(ctx)
	err := c.erase(ctx, "let go a taking back", func(q *coredb.Queries) error {
		return q.ReleaseCommand(ctx, command)
	})
	if err != nil {
		c.log.ErrorContext(ctx, "a taking back with nothing to take back was not let go",
			logging.Attr.LogErrClass(err))
		return workerSendUnrecorded
	}
	return workerSendSettled
}

// writeReactionOutcome records what became of the user's reaction command command in found's chat, as bridgev2's
// status ms says, and reports whether it waits. A reaction the network took is written as its row, keyed as bridgev2
// names it (named, the event id of the user's reaction to the part with the network's emoji id), as a reaction that
// arrives is; one taken back deletes the row it took back, as does one bridgev2 no longer holds a reaction for. Either
// lets the command go, and so does a refusal, after which the timeline stops drawing it. One handed to no network, as
// its login was not logged in, waits for the login to connect (decideOutcomeWaitsForLogin).
func writeReactionOutcome(ctx context.Context, q *coredb.Queries, command string, found coredb.FindCommandRow,
	ms *bridgev2.MessageStatus, named id.EventID,
) (waits bool, err error) {
	var reaction storedReaction
	if err := json.Unmarshal([]byte(found.Event), &reaction); err != nil {
		return false, err
	}
	if waits, err := decideOutcomeWaitsForLogin(ctx, q, found.ChatID, ms); err != nil || waits {
		if err == nil {
			pending, waiting := store.ReadOutboxStatuses()
			err = q.WaitCommand(ctx, coredb.WaitCommandParams{Waiting: waiting, CommandID: command, Pending: pending})
		}
		return waits, err
	}
	took := ms.Status == event.MessageStatusSuccess
	switch {
	case ms.Status != event.MessageStatusSuccess && ms.Status != event.MessageStatusRetriable &&
		ms.Status != event.MessageStatusFail:
		return false, nil
	case found.Kind == corev1.CommandKind_COMMAND_KIND_REACT && took:
		written, ok := parseEventID(named)
		if !ok || written.kind != reactionIDKind || written.chat != found.ChatID {
			return false, fmt.Errorf("react: %w", errUnnamedReaction)
		}
		// bridgev2 answers a reaction it has already, a double tap's, as done, and its row stands as the first made it.
		own, err := q.FindOwnReaction(ctx, coredb.FindOwnReactionParams{ChatID: found.ChatID, SourceID: written.message,
			Emoji: reaction.Emoji})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return false, err
		} else if err == nil && own.Sender == written.sender && own.EmojiID == written.emoji {
			break
		}
		if err := writeReaction(ctx, q, found.ChatID, &database.Reaction{MessageID: networkid.MessageID(written.message),
			SenderID: networkid.UserID(written.sender), EmojiID: networkid.EmojiID(written.emoji), Emoji: reaction.Emoji,
			Timestamp: time.UnixMilli(reaction.At)}, nil, true); err != nil {
			return false, err
		}
	case found.Kind == corev1.CommandKind_COMMAND_KIND_UNREACT &&
		(took || errors.Is(ms.InternalError, bridgev2.ErrTargetMessageNotFound)):
		if err := q.DeleteReaction(ctx, coredb.DeleteReactionParams{ChatID: found.ChatID, SourceID: reaction.Message,
			Sender: reaction.Sender, EmojiID: reaction.EmojiID}); err != nil {
			return false, err
		}
	}
	return false, q.ReleaseCommand(ctx, command)
}
