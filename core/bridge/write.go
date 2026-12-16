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

// errNoChat is a part for a chat whose row is gone, such as one the user deleted while bridgev2 kept its portal.
var errNoChat = errors.New("no such chat")

// writePartEdit replaces a part's content. The part shows as edited only when its sender edited it: a network marks
// the edits it makes itself, such as a late decrypt or a media retry, so that no client draws "Edited" for them.
func writePartEdit(ctx context.Context, q *coredb.Queries, target eventIDRef, c *event.MessageEventContent,
	raw map[string]any, editedMs int64,
) (dropped bool, err error) {
	unrendered, _ := raw["com.beeper.dont_render_edited"].(bool)
	if c.NewContent != nil {
		c = c.NewContent
		raw, _ = raw["m.new_content"].(map[string]any)
	}
	body, err := buildContent(c, raw)
	if err != nil {
		return false, err
	}
	if unrendered {
		return false, q.RewritePart(ctx, coredb.RewritePartParams{ChatID: target.chat,
			SourceID: formatSourceID(target.message), Part: target.part, Text: body.text, Markup: body.markup,
			MediaJson: body.media, Kind: body.kind})
	}
	// The sender's edit drops the options held for the message (reply_options_edit), which the write then erases.
	dropped, err = holdsReplyOptions(ctx, q, target.chat, string(target.message))
	if err != nil {
		return false, err
	}
	return dropped, q.EditPart(ctx, coredb.EditPartParams{ChatID: target.chat, SourceID: formatSourceID(target.message),
		Part: target.part, Text: body.text, Markup: body.markup, MediaJson: body.media, EditedTs: editedMs,
		Kind: body.kind})
}

// writeRedaction honors bridgev2's placeholder and view-limit flags. Replies forget their copies even if the chat
// never held the target, since a bridgev2 patch carried in third_party/patches redacts its deterministic event id.
func writeRedaction(ctx context.Context, q *coredb.Queries, target eventIDRef, redaction *event.RedactionEventContent,
	raw map[string]any,
) error {
	switch target.kind {
	case partIDKind:
		sourceID := formatSourceID(target.message)
		viewLimited, _ := raw["com.beeper.view_limited"].(bool)
		opened := viewLimited && !redaction.DontRenderPlaceholder
		var err error
		switch {
		case redaction.DontRenderPlaceholder:
			err = q.DeleteMessagePart(ctx, coredb.DeleteMessagePartParams{ChatID: target.chat, SourceID: sourceID,
				Part: target.part})
		case opened:
			err = q.MarkPartOpened(ctx, coredb.MarkPartOpenedParams{ChatID: target.chat, SourceID: sourceID,
				Part: target.part})
		default:
			err = q.MarkPartDeleted(ctx, coredb.MarkPartDeletedParams{ChatID: target.chat, SourceID: sourceID, Part: target.part})
		}
		if err != nil {
			return err
		}
		if err := q.DeleteMessageReactions(ctx, coredb.DeleteMessageReactionsParams{ChatID: target.chat,
			SourceID: target.message, Opened: opened}); err != nil {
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

// writeReaction writes a sender's reaction, keyed as bridgev2 keys it, and whether it is the user's, from any device.
// Its emoji is the one the network sent, as bridgev2 keeps it where a sender has one reaction to a message, else the
// reaction's key. A reaction to a message the chat does not hold writes nothing: bridgev2 names only messages it holds,
// and it still holds one deleted for me here (Connector.DeleteForMe), which no reaction may bring back.
func writeReaction(ctx context.Context, q *coredb.Queries, chat int64, meta *database.Reaction, parsed any,
	fromMe bool,
) error {
	held, err := q.HoldsMessage(ctx, coredb.HoldsMessageParams{ChatID: chat, SourceID: formatSourceID(meta.MessageID)})
	if err != nil || !held {
		return err
	}
	emoji := meta.Emoji
	if emoji == "" {
		if r, ok := parsed.(*event.ReactionEventContent); ok {
			emoji = r.RelatesTo.Key
		}
	}
	return q.UpsertReaction(ctx, coredb.UpsertReactionParams{ChatID: chat, SourceID: string(meta.MessageID),
		Sender: string(meta.SenderID), EmojiID: string(meta.EmojiID), Emoji: emoji, Ts: meta.Timestamp.UnixMilli(),
		FromMe: fromMe})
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
	at, err := q.ReadPartPosition(ctx, coredb.ReadPartPositionParams{ChatID: chat,
		SourceID: formatSourceID(target.message), Part: target.part})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	return q.ReadPartsTo(ctx, coredb.ReadPartsToParams{ChatID: chat, FromMe: true, SortTs: at.SortTs, Seq: at.Seq,
		Read: corev1.MessageStatus_MESSAGE_STATUS_READ, Was: corev1.MessageStatus_MESSAGE_STATUS_SENT,
		OrWas: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
}

// writeReadToPart is the user's read up to a part, on any device (writeReadToPosition); a part the chat does not hold
// reads it all.
func writeReadToPart(ctx context.Context, q *coredb.Queries, chat int64, message, part string) error {
	at, err := q.ReadPartPosition(ctx, coredb.ReadPartPositionParams{ChatID: chat, SourceID: formatSourceID(message),
		Part: part})
	if errors.Is(err, sql.ErrNoRows) {
		if err := q.ClearChatNotifyDue(ctx, chat); err != nil {
			return err
		}
		return q.ReadChat(ctx, coredb.ReadChatParams{ID: chat})
	} else if err != nil {
		return err
	}
	return writeReadToPosition(ctx, q, chat, at.SortTs, at.Seq)
}

// writeReadToPosition is the user's read up to a position in a chat's timeline: the chat's unread count and mark, the
// status of the parts they received up to it, and what of it was due to notify. What is left unread is what the chat
// received after the position (coredb's CountUnreadAfter).
func writeReadToPosition(ctx context.Context, q *coredb.Queries, chat, sortTs, seq int64) error {
	if err := q.ClearNotifyDueTo(ctx, coredb.ClearNotifyDueToParams{ChatID: chat, SortTs: sortTs,
		Seq: seq}); err != nil {
		return err
	}
	unread, err := q.CountUnreadAfter(ctx, coredb.CountUnreadAfterParams{ChatID: chat, SortTs: sortTs, Seq: seq})
	if err != nil {
		return err
	}
	if err := q.ReadChat(ctx, coredb.ReadChatParams{Unread: unread, ID: chat}); err != nil {
		return err
	}
	return q.ReadPartsTo(ctx, coredb.ReadPartsToParams{ChatID: chat, FromMe: false, SortTs: sortTs, Seq: seq,
		Read: corev1.MessageStatus_MESSAGE_STATUS_READ, Was: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED,
		OrWas: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
}

// writeOwnPart is the rule of a part the user sent, from this phone or another: the chat's last activity moves to the
// part's time, and the chat is read up to its position, as the source apps do. A send from this phone has no source id
// yet, so the part is named by its position, not by an id.
func writeOwnPart(ctx context.Context, q *coredb.Queries, chat, sortTs, seq int64) error {
	if err := q.NoteMessages(ctx, coredb.NoteMessagesParams{ID: chat, SortTs: sortTs}); err != nil {
		return err
	}
	return writeReadToPosition(ctx, q, chat, sortTs, seq)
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
	// dropped is whether a part written was the user's reply to a message that held options, which its insert dropped
	// (reply_options_reply), so the write must erase.
	dropped bool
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
// decision that the user's own login sent it, from this device or another. It answers the rowid of the part it wrote,
// or 0 where the chat held it.
func (a *arrivalWrite) insert(ctx context.Context, q *coredb.Queries, meta *database.Message,
	c *event.MessageEventContent, raw map[string]any, fromMe bool,
) (int64, error) {
	body, err := buildContent(c, raw)
	if err != nil {
		return 0, err
	}
	quote, err := buildQuotedContent(c)
	if err != nil {
		return 0, err
	}
	if quote != (quotedContent{}) {
		// A reply to a message the chat holds deleted for everyone, live or in history that fills a gap after the
		// delete, keeps no copy of it, as writeRedaction leaves the replies that came before.
		gone, err := q.HoldsDeleted(ctx, coredb.HoldsDeletedParams{ChatID: a.chat,
			SourceID: formatSourceID(meta.ReplyTo.MessageID)})
		if err != nil {
			return 0, err
		}
		if gone {
			quote = quotedContent{}
		}
	}
	status := corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	if fromMe {
		status = corev1.MessageStatus_MESSAGE_STATUS_SENT
		held, err := holdsReplyOptions(ctx, q, a.chat, string(meta.ReplyTo.MessageID))
		if err != nil {
			return 0, err
		}
		a.dropped = a.dropped || held
	}
	rowid, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: a.chat, SourceID: formatSourceID(meta.ID),
		Part: string(meta.PartID), SortTs: meta.Timestamp.UnixMilli(), Sender: string(meta.SenderID), FromMe: fromMe,
		Text: body.text, Markup: body.markup, ReplyTo: string(meta.ReplyTo.MessageID),
		ReplyToPart: formatReplyPartID(meta.ReplyTo.PartID), MediaJson: body.media,
		Status: status, QuoteSender: quote.sender, QuoteFromMe: quote.fromMe, QuoteText: quote.body.text,
		QuoteMediaJson: quote.body.media, Kind: body.kind})
	if errors.Is(err, sql.ErrNoRows) {
		// No row came back: the chat, which exists, holds the part already.
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	ts := meta.Timestamp.UnixMilli()
	a.newest = max(a.newest, ts)
	if fromMe && (a.own == nil || ts >= a.ownTs) {
		a.own, a.ownTs = meta, ts
	}
	return rowid, nil
}

// updateChat adds the new messages to the chat's unread count, those received after where its timeline ended before the
// write (coredb's CountUnreadAfter), and moves its last activity. Older parts are history the user saw before. A part
// the user sent, from any device, reads the chat up to it, as the source apps do.
func (a *arrivalWrite) updateChat(ctx context.Context, q *coredb.Queries) error {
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
	at, err := q.ReadPartPosition(ctx, coredb.ReadPartPositionParams{ChatID: a.chat,
		SourceID: formatSourceID(a.own.ID), Part: string(a.own.PartID)})
	if err != nil {
		return err
	}
	return writeOwnPart(ctx, q, a.chat, at.SortTs, at.Seq)
}
