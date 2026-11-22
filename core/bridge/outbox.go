package bridge

import (
	"context"
	"errors"
	"fmt"
	"time"

	"maunium.net/go/mautrix/bridgev2"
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
	// Sender is the network's id of the user in the chat, which the row keeps as its sender.
	Sender string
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
func (c *Connector) Send(ctx context.Context, chat int64, text Text) (int64, error) {
	var replyPart *networkid.PartID
	if text.ReplyTo.Message != "" {
		part := networkid.PartID(text.ReplyTo.Part)
		replyPart = &part
	}
	var rowid int64
	if err := c.write(ctx, "send", func(q *coredb.Queries) error {
		var err error
		rowid, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SortTs: text.At.UnixMilli(),
			Sender: text.Sender, FromMe: true, Text: text.Body, ReplyTo: text.ReplyTo.Message,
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

// React queues the user's reaction of emoji to a part of chat, at a time. bridgev2 keeps the reaction under the event
// id of the user's reaction to the part with the emoji id the network gives it (GenerateReactionEventID), as it keeps
// one that arrives, so the event's own id names nothing.
func (c *Connector) React(ctx context.Context, chat int64, to Part, emoji string, at time.Time) error {
	return c.queue(ctx, "react", &event.Event{Type: event.EventReaction, ID: otherEventID(), RoomID: roomID(chat),
		Timestamp: at.UnixMilli(), Content: event.Content{Parsed: &event.ReactionEventContent{
			RelatesTo: event.RelatesTo{Type: event.RelAnnotation, EventID: to.eventID(chat), Key: emoji},
		}}})
}

// Reaction is one sender's reaction to a part, by what its row holds.
type Reaction struct {
	To Part
	// Sender is the network's id of who reacted, and EmojiID the network's id of the reaction.
	Sender, EmojiID string
}

// Unreact queues the removal of the user's reaction to a part of chat at a time: the redaction of the event bridgev2
// keeps it under.
func (c *Connector) Unreact(ctx context.Context, chat int64, r Reaction, at time.Time) error {
	reaction := reactionEventID(chat, networkid.MessageID(r.To.Message), networkid.PartID(r.To.Part),
		networkid.UserID(r.Sender), networkid.EmojiID(r.EmojiID))
	return c.queue(ctx, "unreact", &event.Event{Type: event.EventRedaction, ID: otherEventID(), Redacts: reaction,
		RoomID: roomID(chat), Timestamp: at.UnixMilli(),
		Content: event.Content{Parsed: &event.RedactionEventContent{Redacts: reaction}}})
}

// queue hands evt, the user's, to bridgev2 as Matrix delivers an event, and returns whether bridgev2 took it. An error
// bridgev2 returns can quote what it was handed, the network's ids and the user's words among it, so queue returns it
// as a sensitive.Err: it prints as sensitive.Redacted, and errors.Is still sees it, so the apps get its kind, never its
// text.
func (c *Connector) queue(ctx context.Context, what string, evt *event.Event) error {
	res := c.dispatch(ctx, evt)
	switch {
	case res.Error != nil:
		return fmt.Errorf("%s: %w", what, sensitive.NewErr(res.Error))
	case !res.Success && !res.Queued:
		return fmt.Errorf("%s: %w", what, errNotQueued)
	}
	return nil
}

// dispatch hands evt to bridgev2 as the user's, as Matrix delivers an event: a room event is sent by UserID, and an
// ephemeral one, such as a receipt, names its user in its content.
func (c *Connector) dispatch(ctx context.Context, evt *event.Event) bridgev2.EventHandlingResult {
	if evt.Type.Class != event.EphemeralEventType {
		evt.Sender = UserID
	}
	return c.bridge.QueueMatrixEvent(ctx, evt)
}

// eventID is the event id of the part, as bridgev2 names it in a relation.
func (p Part) eventID(chat int64) id.EventID {
	return partEventID(chat, networkid.MessageID(p.Message), networkid.PartID(p.Part))
}
