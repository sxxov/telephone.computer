package bridge

import (
	"context"
	"database/sql"
	"errors"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// writesTimeline reports whether events of a type are messages the timeline shows: messages and stickers. bridgev2
// sends others as messages too, such as poll votes, which are no row of their own.
func writesTimeline(t event.Type) bool { return t == event.EventMessage || t == event.EventSticker }

// errNoChat is a part for a chat whose row is gone, such as one the user deleted while bridgev2 kept its portal.
var errNoChat = errors.New("no such chat")

// writePartEdit replaces a part's content with an edit's new content.
func writePartEdit(ctx context.Context, q *coredb.Queries, target eventIDRef, c *event.MessageEventContent, raw map[string]any,
	editedMs int64,
) error {
	if c.NewContent != nil {
		c = c.NewContent
		raw, _ = raw["m.new_content"].(map[string]any)
	}
	body, err := buildContent(c, raw)
	if err != nil {
		return err
	}
	return q.EditPart(ctx, coredb.EditPartParams{ChatID: target.chat, SourceID: formatSourceID(target.message),
		Part: target.part, Text: body.text, Markup: body.markup, MediaJson: body.media, EditedTs: editedMs})
}

// writeRedaction deletes what an event id names: a message part for everyone, with every reply's copy of its message,
// or a reaction. A message the chat never held names its first part's event id still (a carried bridgev2 patch in
// third_party/patches until upstream takes it), so its replies forget their copies of it.
func writeRedaction(ctx context.Context, q *coredb.Queries, target eventIDRef) error {
	switch target.kind {
	case partIDKind:
		if err := q.DeletePart(ctx, coredb.DeletePartParams{ChatID: target.chat, SourceID: formatSourceID(target.message),
			Part: target.part}); err != nil {
			return err
		}
		return q.ForgetCopiesOf(ctx, coredb.ForgetCopiesOfParams{ChatID: target.chat,
			ReplyTo: string(target.message)})
	case reactionIDKind:
		return q.DeleteReaction(ctx, coredb.DeleteReactionParams{ChatID: target.chat, SourceID: target.message,
			Sender: target.sender, EmojiID: target.emoji})
	}
	return nil
}

// writeReaction writes a sender's reaction, keyed as bridgev2 keys it. Its emoji is the one the network sent, as
// bridgev2 keeps it where a sender has one reaction to a message, else the reaction's key.
func writeReaction(ctx context.Context, q *coredb.Queries, chat int64, meta *database.Reaction, parsed any) error {
	emoji := meta.Emoji
	if emoji == "" {
		if r, ok := parsed.(*event.ReactionEventContent); ok {
			emoji = r.RelatesTo.Key
		}
	}
	return q.UpsertReaction(ctx, coredb.UpsertReactionParams{ChatID: chat, SourceID: string(meta.MessageID),
		Sender: string(meta.SenderID), EmojiID: string(meta.EmojiID), Emoji: emoji, Ts: meta.Timestamp.UnixMilli()})
}

// writeReadBy is a contact's read up to a part, at ts: their receipt, of Matrix's read type, the one receipt bridgev2
// gives with its time (a delivery moves the user's part to delivered, and keeps no row). In a DM the user's parts up to
// it are read. In a group a part is read once every member has read it, which no row here knows, so the user's parts
// keep their status.
func writeReadBy(ctx context.Context, q *coredb.Queries, chat int64, reader string, target eventIDRef, ts int64) error {
	if err := q.UpsertReceipt(ctx, coredb.UpsertReceiptParams{ChatID: chat, Reader: reader,
		Kind: string(event.ReceiptTypeRead), SourceID: target.message, Ts: ts}); err != nil {
		return err
	}
	kind, err := q.ReadChatKind(ctx, chat)
	if err != nil || kind != string(database.RoomTypeDM) {
		return err
	}
	return q.ReadPartsTo(ctx, coredb.ReadPartsToParams{ChatID: chat, FromMe: true, SourceID: formatSourceID(target.message),
		Part: target.part, Read: corev1.MessageStatus_MESSAGE_STATUS_READ,
		Was: corev1.MessageStatus_MESSAGE_STATUS_SENT, OrWas: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
}

// writeReadTo is the user's read up to a part, on any device: the chat's unread count and mark, and the status of the
// parts they received up to it. What is left unread is what the chat received after the part (coredb's
// CountUnreadAfter); a part the chat does not hold reads it all.
func writeReadTo(ctx context.Context, q *coredb.Queries, chat int64, message, part string) error {
	var unread int64
	at, err := q.ReadPartPosition(ctx, coredb.ReadPartPositionParams{ChatID: chat, SourceID: formatSourceID(message), Part: part})
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return err
	default:
		unread, err = q.CountUnreadAfter(ctx, coredb.CountUnreadAfterParams{ChatID: chat, SortTs: at.SortTs, Seq: at.Seq})
		if err != nil {
			return err
		}
	}
	if err := q.ReadChat(ctx, coredb.ReadChatParams{Unread: unread, ID: chat}); err != nil {
		return err
	}
	return q.ReadPartsTo(ctx, coredb.ReadPartsToParams{ChatID: chat, FromMe: false, SourceID: formatSourceID(message),
		Part: part, Read: corev1.MessageStatus_MESSAGE_STATUS_READ,
		Was: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, OrWas: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
}

// arrivalWrite are the parts a write adds to a chat, which move its unread count and last activity.
type arrivalWrite struct {
	chat int64
	// before is where the chat's timeline ended before the write: its newest message's time and its last seq. Every
	// part the write adds is after it, and every part the chat held is at or before it.
	before coredb.ReadChatEndRow
	newest int64
	// own is the newest part written that the user sent, if any, and ownTs its sort time.
	own   *database.Message
	ownTs int64
}

// startArrivalWrite starts a write of parts to a chat, which must exist: a part for a chat whose row is gone has
// nowhere to go.
func startArrivalWrite(ctx context.Context, q *coredb.Queries, chat int64) (arrivalWrite, error) {
	end, err := q.ReadChatEnd(ctx, chat)
	if errors.Is(err, sql.ErrNoRows) {
		return arrivalWrite{}, errNoChat
	}
	return arrivalWrite{chat: chat, before: end}, err
}

// insert writes a message part bridgev2 sent, unless the chat holds it already, and counts it. fromMe is bridgev2's
// decision that the user's own login sent it, from this device or another.
func (a *arrivalWrite) insert(ctx context.Context, q *coredb.Queries, meta *database.Message,
	c *event.MessageEventContent, raw map[string]any, fromMe bool,
) error {
	body, err := buildContent(c, raw)
	if err != nil {
		return err
	}
	quote, err := buildQuotedContent(c)
	if err != nil {
		return err
	}
	if quote != (quotedContent{}) {
		// A reply to a message the chat holds deleted for everyone, live or in history that fills a gap after the
		// delete, keeps no copy of it, as redact leaves the replies that came before.
		gone, err := q.HoldsDeleted(ctx, coredb.HoldsDeletedParams{ChatID: a.chat,
			SourceID: formatSourceID(meta.ReplyTo.MessageID)})
		if err != nil {
			return err
		}
		if gone {
			quote = quotedContent{}
		}
	}
	status := corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	if fromMe {
		status = corev1.MessageStatus_MESSAGE_STATUS_SENT
	}
	_, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: a.chat, SourceID: formatSourceID(meta.ID),
		Part: string(meta.PartID), SortTs: meta.Timestamp.UnixMilli(), Sender: string(meta.SenderID), FromMe: fromMe,
		Text: body.text, Markup: body.markup, ReplyTo: string(meta.ReplyTo.MessageID),
		ReplyToPart: formatReplyPartID(meta.ReplyTo.PartID), MediaJson: body.media,
		Status: status, QuoteSender: quote.sender, QuoteFromMe: quote.fromMe, QuoteText: quote.body.text,
		QuoteMediaJson: quote.body.media})
	if errors.Is(err, sql.ErrNoRows) {
		// No row came back: the chat, which exists, holds the part already.
		return nil
	} else if err != nil {
		return err
	}
	ts := meta.Timestamp.UnixMilli()
	a.newest = max(a.newest, ts)
	if fromMe && (a.own == nil || ts >= a.ownTs) {
		a.own, a.ownTs = meta, ts
	}
	return nil
}

// note adds the new messages to the chat's unread count, those received after where its timeline ended before the write
// (coredb's CountUnreadAfter), and moves its last activity. Older parts are history the user saw before. A part the
// user sent, from any device, reads the chat up to it, as the source apps do.
func (a *arrivalWrite) note(ctx context.Context, q *coredb.Queries) error {
	if a.newest == 0 {
		return nil
	}
	unread, err := q.CountUnreadAfter(ctx, coredb.CountUnreadAfterParams{ChatID: a.chat, SortTs: a.before.SortTs,
		Seq: a.before.LastSeq})
	if err != nil {
		return err
	}
	if err := q.NoteMessages(ctx, coredb.NoteMessagesParams{ID: a.chat, Unread: unread, SortTs: a.newest}); err != nil {
		return err
	}
	if a.own == nil || a.ownTs < a.before.SortTs {
		return nil
	}
	return writeReadTo(ctx, q, a.chat, string(a.own.ID), string(a.own.PartID))
}
