package bridge

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/sensitive"
)

// The outbox's door (RFC §5.3, outgoing): each thing the user does in a chat reaches its network as the Matrix event
// a Matrix client would send for it, queued for bridgev2 (Bridge.QueueMatrixEvent), which hands it to the network's
// connector. What the network answered comes back through SendMessageStatus, keyed by the event's id.

// Text is a text message the user sends from this device.
type Text struct {
	// Body is what the user wrote, sent as written.
	Body string
	// ReplyTo is the message part it replies to, or the zero Part.
	ReplyTo Part
	// At is when the user sent it.
	At time.Time
}

// Part is a message part, by the message and part ids its row holds.
type Part struct {
	Message, Part string
}

// Send writes text as a pending row of chat at once, claimed by the outbox in the same transaction, then queues its
// message event under the row's event id (SendEventID), and returns the row's rowid. The row's status moves as the
// network answers (sendOutcome), which lets the claim go; a claim the process dies holding makes the send unknown at
// the next start (store.Open). A send bridgev2 did not take leaves the row pending and unclaimed, and returns the
// error.
//
// The row's sender is the user's id on the network in the chat, as the chat's rows hold it (coredb's OwnSender), since
// bridgev2 names the user by no id of the network's: "" in a chat whose rows hold no message the user sent from
// another device.
func (c *Connector) Send(ctx context.Context, chat int64, text Text) (int64, error) {
	var replyPart *networkid.PartID
	if text.ReplyTo.Message != "" {
		part := networkid.PartID(text.ReplyTo.Part)
		replyPart = &part
	}
	var rowid int64
	if err := c.write(ctx, "send", func(q *coredb.Queries) error {
		sender, err := q.OwnSender(ctx, chat)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		rowid, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SortTs: text.At.UnixMilli(),
			Sender: sender, FromMe: true, Text: text.Body, ReplyTo: text.ReplyTo.Message,
			ReplyToPart: replyToPart(replyPart), Status: corev1.MessageStatus_MESSAGE_STATUS_PENDING})
		if err != nil {
			return err
		}
		return q.ClaimSend(ctx, rowid)
	}); err != nil {
		return 0, err
	}
	content := &event.MessageEventContent{MsgType: event.MsgText, Body: text.Body}
	if text.ReplyTo.Message != "" {
		content.RelatesTo = (&event.RelatesTo{}).SetReplyTo(text.ReplyTo.eventID(chat))
	}
	res := c.dispatch(ctx, &event.Event{Type: event.EventMessage, ID: SendEventID(chat, rowid), RoomID: roomID(chat),
		Timestamp: text.At.UnixMilli(), Content: event.Content{Parsed: content}})
	if !res.Success && !res.Queued && res.Error == nil {
		// Nothing reached the network: the row stays pending, and the outbox lets it go.
		return rowid, errors.Join(fmt.Errorf("send: %w", errNotQueued), c.write(ctx, "send", func(q *coredb.Queries) error {
			return q.ReleaseSend(ctx, rowid)
		}))
	}
	// Any refusal, the network's or bridgev2's, reached the row as the send's message status.
	return rowid, nil
}

// errUnnamedReaction is a reaction bridgev2 handled that it named no reaction event for: it does with
// outgoing_message_re_id set.
var errUnnamedReaction = errors.New("bridgev2 named no reaction for a reaction the network took")

// React queues the user's reaction of emoji to a part of chat, at a time, and once the network has it, writes its row.
// bridgev2 keeps the reaction under the event id of the user's reaction to the part with the emoji id the network
// gives it (GenerateReactionEventID), as it keeps one that arrives, and answers that id, so the row is keyed as one
// that arrives is: by the sender and emoji id the network gave. The event's own id names nothing. A reaction that
// replaces the user's last, on a network where a sender has one reaction to a message, redacts the last through this
// side before bridgev2 answers, so the new row replaces the last.
func (c *Connector) React(ctx context.Context, chat int64, to Part, emoji string, at time.Time) error {
	res := c.dispatch(ctx, &event.Event{Type: event.EventReaction, ID: otherEventID(), RoomID: roomID(chat),
		Timestamp: at.UnixMilli(), Content: event.Content{Parsed: &event.ReactionEventContent{
			RelatesTo: event.RelatesTo{Type: event.RelAnnotation, EventID: to.eventID(chat), Key: emoji},
		}}})
	if err := handled("react", res); err != nil {
		return err
	}
	reaction, ok := eventOf(res.EventID)
	if !ok || reaction.kind != reactionEvent || reaction.chat != chat {
		return fmt.Errorf("react: %w", errUnnamedReaction)
	}
	return c.write(ctx, "react", func(q *coredb.Queries) error {
		return upsertReaction(ctx, q, chat, &database.Reaction{MessageID: networkid.MessageID(reaction.message),
			SenderID: networkid.UserID(reaction.sender), EmojiID: networkid.EmojiID(reaction.emoji), Emoji: emoji,
			Timestamp: at}, nil)
	})
}

// Reaction is one sender's reaction to a part, by what its row holds.
type Reaction struct {
	To Part
	// Sender is the network's id of who reacted, and EmojiID the network's id of the reaction.
	Sender, EmojiID string
}

// Unreact queues the removal of the user's reaction to a part of chat at a time, the redaction of the event bridgev2
// keeps it under, and once bridgev2 has handed it to the network, deletes its row: bridgev2 tells this side of no
// redaction the user sent.
func (c *Connector) Unreact(ctx context.Context, chat int64, r Reaction, at time.Time) error {
	redacts := reactionEventID(chat, networkid.MessageID(r.To.Message), networkid.PartID(r.To.Part),
		networkid.UserID(r.Sender), networkid.EmojiID(r.EmojiID))
	reaction, _ := eventOf(redacts)
	if err := c.queue(ctx, "unreact", &event.Event{Type: event.EventRedaction, ID: otherEventID(), Redacts: redacts,
		RoomID: roomID(chat), Timestamp: at.UnixMilli(),
		Content: event.Content{Parsed: &event.RedactionEventContent{Redacts: redacts}}}); err != nil {
		return err
	}
	return c.erase(ctx, "unreact", func(q *coredb.Queries) error { return redact(ctx, q, reaction) })
}

// queue hands evt, the user's, to bridgev2 as Matrix delivers an event, and returns whether bridgev2 took it (handled).
func (c *Connector) queue(ctx context.Context, what string, evt *event.Event) error {
	return handled(what, c.dispatch(ctx, evt))
}

// handled is whether bridgev2 took an event, as it answered. An error bridgev2 returns can quote what it was handed,
// the network's ids and the user's words among it, so handled returns it as a sensitive.Err: it prints as
// sensitive.Redacted, and errors.Is still sees it, so the apps get its kind, never its text.
func handled(what string, res bridgev2.EventHandlingResult) error {
	switch {
	case res.Error != nil:
		return fmt.Errorf("%s: %w", what, sensitive.NewErr(res.Error))
	case !res.Success && !res.Queued:
		return fmt.Errorf("%s: %w", what, errNotQueued)
	}
	return nil
}

// sendGap is C130's human pace at the outbox's door: what the user sends to a chat (a message, a reaction, an edit or
// a delete) goes to the network no sooner than this after the last began, across every chat of the bridge. The number
// is ours: C130 names no figure, and Beeper publishes none.
const sendGap = time.Second

// dispatch hands evt to bridgev2 as the user's, as Matrix delivers an event: a room event is sent by UserID, and an
// ephemeral one, such as a receipt, names its user in its content. A message event goes in its turn at the door
// (pace); one whose context ends before its turn is handed to no one, and bridgev2's answer is that it took no action.
func (c *Connector) dispatch(ctx context.Context, evt *event.Event) bridgev2.EventHandlingResult {
	if evt.Type.Class == event.EphemeralEventType {
		return c.bridge.QueueMatrixEvent(ctx, evt)
	}
	evt.Sender = UserID
	if evt.Type.Class != event.MessageEventType {
		return c.bridge.QueueMatrixEvent(ctx, evt)
	}
	var res bridgev2.EventHandlingResult
	if err := c.pace(ctx, func() { res = c.bridge.QueueMatrixEvent(ctx, evt) }); err != nil {
		return bridgev2.EventHandlingResultIgnored
	}
	return res
}

// pace runs send in its turn at the outbox's door (C130): one at a time, each no sooner than sendGap after the one
// before it began, so a send after a quiet spell goes at once. It returns the context's error, having run nothing, if
// the context ends first.
func (c *Connector) pace(ctx context.Context, send func()) error {
	var next time.Time
	select {
	case next = <-c.turn:
	case <-ctx.Done():
		return ctx.Err()
	}
	if wait := time.Until(next); wait > 0 {
		timer := time.NewTimer(wait)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			c.turn <- next
			return ctx.Err()
		}
	}
	began := time.Now()
	defer func() { c.turn <- began.Add(sendGap) }()
	send()
	return nil
}

// eventID is the event id of the part, as bridgev2 names it in a relation.
func (p Part) eventID(chat int64) id.EventID {
	return partEventID(chat, networkid.MessageID(p.Message), networkid.PartID(p.Part))
}
