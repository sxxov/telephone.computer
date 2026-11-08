package bridge

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge/markup"
	coredb "telephone.computer/core/store/gen"
)

// errNotOurs is a room, event or content URI this side never minted.
var errNotOurs = errors.New("an id this side never minted")

// timeline reports whether events of a type are messages the timeline shows: messages and stickers. bridgev2 sends
// others as messages too, such as poll votes, which are no row of their own.
func timeline(t event.Type) bool { return t == event.EventMessage || t == event.EventSticker }

// sourceID is a network message id as a message row holds it.
func sourceID[T ~string](message T) sql.NullString {
	return sql.NullString{String: string(message), Valid: true}
}

// content is a message part's content as its row holds it.
type content struct {
	text   string
	markup markup.HTML
	media  string
}

// contentOf reads a part's Matrix content. A media part's text and markup are its caption's; its media is the
// content's media fields in upstream's own encoding, which name the network's media by content URI.
func contentOf(c *event.MessageEventContent) (content, error) {
	if c.URL == "" && c.File == nil {
		var formatted markup.HTML
		if c.Format == event.FormatHTML && c.FormattedBody != "" {
			formatted = markup.Of(c.FormattedBody)
		}
		return content{text: c.Body, markup: formatted}, nil
	}
	media, err := json.Marshal(&event.MessageEventContent{MsgType: c.MsgType, URL: c.URL, File: c.File, Info: c.Info,
		FileName: c.GetFileName()})
	if err != nil {
		return content{}, err
	}
	var formatted markup.HTML
	if caption := c.GetFormattedCaption(); caption != "" {
		formatted = markup.Of(caption)
	}
	return content{text: c.GetCaption(), markup: formatted, media: string(media)}, nil
}

// insertPart writes a message part bridgev2 sent, unless the chat holds it already, and reports whether it wrote it.
// fromMe is bridgev2's decision that the user's own login sent it, from this device or another.
func insertPart(ctx context.Context, q *coredb.Queries, chat int64, meta *database.Message,
	c *event.MessageEventContent, fromMe bool,
) (bool, error) {
	body, err := contentOf(c)
	if err != nil {
		return false, err
	}
	status := corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	if fromMe {
		status = corev1.MessageStatus_MESSAGE_STATUS_SENT
	}
	_, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SourceID: sourceID(meta.ID),
		Part: string(meta.PartID), SortTs: meta.Timestamp.UnixMilli(), Sender: string(meta.SenderID), FromMe: fromMe,
		Text: body.text, Markup: body.markup, ReplyTo: string(meta.ReplyTo.MessageID), MediaJson: body.media,
		Status: status})
	if !errors.Is(err, sql.ErrNoRows) {
		return err == nil, err
	}
	// No row came back: the chat holds the part already, or there is no such chat and the part has nowhere to go.
	if _, err := q.ChatActivity(ctx, chat); errors.Is(err, sql.ErrNoRows) {
		return false, errNoChat
	} else if err != nil {
		return false, err
	}
	return false, nil
}

// errNoChat is a part for a chat whose row is gone, such as one the user deleted while bridgev2 kept its portal.
var errNoChat = errors.New("no such chat")

// editPart replaces a part's content with an edit's new content.
func editPart(ctx context.Context, q *coredb.Queries, target eventRef, c *event.MessageEventContent,
	editedMs int64,
) error {
	if c.NewContent != nil {
		c = c.NewContent
	}
	body, err := contentOf(c)
	if err != nil {
		return err
	}
	return q.EditPart(ctx, coredb.EditPartParams{ChatID: target.chat, SourceID: sourceID(target.message),
		Part: target.part, Text: body.text, Markup: body.markup, MediaJson: body.media, EditedTs: editedMs})
}

// redact deletes what an event id names: a message part for everyone, or a reaction.
func redact(ctx context.Context, q *coredb.Queries, target eventRef) error {
	switch target.kind {
	case partEvent:
		return q.DeletePart(ctx, coredb.DeletePartParams{ChatID: target.chat, SourceID: sourceID(target.message),
			Part: target.part})
	case reactionEvent:
		return q.DeleteReaction(ctx, coredb.DeleteReactionParams{ChatID: target.chat, SourceID: target.message,
			Sender: target.sender, EmojiID: target.emoji})
	}
	return nil
}

// upsertReaction writes a sender's reaction, keyed as bridgev2 keys it. Its emoji is the one the network sent, as
// bridgev2 keeps it where a sender has one reaction to a message, else the reaction's key.
func upsertReaction(ctx context.Context, q *coredb.Queries, chat int64, meta *database.Reaction, parsed any) error {
	emoji := meta.Emoji
	if emoji == "" {
		if r, ok := parsed.(*event.ReactionEventContent); ok {
			emoji = r.RelatesTo.Key
		}
	}
	return q.UpsertReaction(ctx, coredb.UpsertReactionParams{ChatID: chat, SourceID: string(meta.MessageID),
		Sender: string(meta.SenderID), EmojiID: string(meta.EmojiID), Emoji: emoji, Ts: meta.Timestamp.UnixMilli()})
}

// readBy is a contact's read up to a part, at ts: their receipt, of Matrix's read type, the one receipt bridgev2 gives
// with its time (a delivery moves the user's part to delivered, and keeps no row). In a DM the user's parts up to it
// are read. In a group a part is read once every member has read it, which no row here knows, so the user's parts
// keep their status.
func readBy(ctx context.Context, q *coredb.Queries, chat int64, reader string, target eventRef, ts int64) error {
	if err := q.UpsertReceipt(ctx, coredb.UpsertReceiptParams{ChatID: chat, Reader: reader,
		Kind: string(event.ReceiptTypeRead), SourceID: target.message, Ts: ts}); err != nil {
		return err
	}
	kind, err := q.ChatKind(ctx, chat)
	if err != nil || kind != string(database.RoomTypeDM) {
		return err
	}
	return q.ReadPartsTo(ctx, coredb.ReadPartsToParams{ChatID: chat, FromMe: true, SourceID: sourceID(target.message),
		Part: target.part, Read: corev1.MessageStatus_MESSAGE_STATUS_READ,
		Was: corev1.MessageStatus_MESSAGE_STATUS_SENT, OrWas: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
}

// errUnnamedSend is a send the network took that bridgev2 named no part for: it does with outgoing_message_re_id set.
var errUnnamedSend = errors.New("bridgev2 named no part for a send the network took")

// sendOutcome records what became of a send from this device, as bridgev2's message status says. A send the network
// took takes the network's message and part ids, from the event id bridgev2 names its part by, the one this side
// generates for it (outgoing_message_re_id), and is sent. One it refused fails, for now or for good, with the reason's
// code alone: the status's message and error can quote the network's text. Any other status changes nothing.
func sendOutcome(ctx context.Context, q *coredb.Queries, send eventRef, ms *bridgev2.MessageStatus,
	named id.EventID,
) error {
	pending, waiting := corev1.MessageStatus_MESSAGE_STATUS_PENDING, corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
	var failed corev1.MessageStatus
	switch ms.Status {
	case event.MessageStatusSuccess:
		part, ok := eventOf(named)
		if !ok || part.kind != partEvent || part.chat != send.chat {
			return errUnnamedSend
		}
		return q.SentPart(ctx, coredb.SentPartParams{SourceID: sourceID(part.message), Part: part.part,
			Sent: corev1.MessageStatus_MESSAGE_STATUS_SENT, Rowid: send.rowid, ChatID: send.chat, Pending: pending,
			Waiting: waiting})
	case event.MessageStatusRetriable:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE
	case event.MessageStatusFail:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT
	case event.MessageStatusPending:
		// The network has yet to answer.
		return nil
	default:
		return nil
	}
	return q.FailPart(ctx, coredb.FailPartParams{Status: failed, Failure: string(ms.ErrorReason), Rowid: send.rowid,
		ChatID: send.chat, Pending: pending, Waiting: waiting})
}

// readTo is the user's read up to a part, on any device: the chat's unread count and mark, and the status of the
// parts they received up to it. What is left unread is what the chat received after the part (coredb's UnreadAfter);
// a part the chat does not hold reads it all.
func readTo(ctx context.Context, q *coredb.Queries, chat int64, message, part string) error {
	var unread int64
	at, err := q.PartPosition(ctx, coredb.PartPositionParams{ChatID: chat, SourceID: sourceID(message), Part: part})
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return err
	default:
		unread, err = q.UnreadAfter(ctx, coredb.UnreadAfterParams{ChatID: chat, SortTs: at.SortTs, Seq: at.Seq})
		if err != nil {
			return err
		}
	}
	if err := q.ReadChat(ctx, coredb.ReadChatParams{Unread: unread, ID: chat}); err != nil {
		return err
	}
	return q.ReadPartsTo(ctx, coredb.ReadPartsToParams{ChatID: chat, FromMe: false, SourceID: sourceID(message),
		Part: part, Read: corev1.MessageStatus_MESSAGE_STATUS_READ,
		Was: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, OrWas: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
}

// arrivals are the parts a write added to a chat, which move its unread count and last activity.
type arrivals struct {
	// received are the messages the user received that the write added parts of, by id.
	received map[networkid.MessageID]receivedParts
	newest   int64
	// own is the newest part written that the user sent, if any, and ownTs its sort time.
	own   *database.Message
	ownTs int64
}

// receivedParts are a received message's parts a write added: their newest sort time, and how many.
type receivedParts struct{ ts, parts int64 }

// add counts a part written, by the user or to them.
func (a *arrivals) add(part *database.Message, fromMe bool) {
	ts := part.Timestamp.UnixMilli()
	a.newest = max(a.newest, ts)
	switch {
	case !fromMe:
		if a.received == nil {
			a.received = map[networkid.MessageID]receivedParts{}
		}
		r := a.received[part.ID]
		a.received[part.ID] = receivedParts{ts: max(r.ts, ts), parts: r.parts + 1}
	case a.own == nil || ts >= a.ownTs:
		a.own, a.ownTs = part, ts
	}
}

// unread is how many new messages the write added, by the rule coredb's UnreadAfter owns: a message the user received,
// no older than the chat's newest before the write, of which the chat held no part before it, once whatever its parts.
func (a *arrivals) unread(ctx context.Context, q *coredb.Queries, chat, activity int64) (int64, error) {
	var n int64
	for id, r := range a.received {
		if r.ts < activity {
			continue
		}
		held, err := q.MessageParts(ctx, coredb.MessagePartsParams{ChatID: chat, SourceID: sourceID(id)})
		if err != nil {
			return 0, err
		}
		if held == r.parts {
			n++
		}
	}
	return n, nil
}

// note adds the new messages to the chat's unread count (unread), and moves its last activity. Older parts are history
// the user saw before. A part the user sent, from any device, reads the chat up to it, as the source apps do.
func (a *arrivals) note(ctx context.Context, q *coredb.Queries, chat int64) error {
	if a.newest == 0 {
		return nil
	}
	activity, err := q.ChatActivity(ctx, chat)
	if err != nil {
		return err
	}
	unread, err := a.unread(ctx, q, chat, activity)
	if err != nil {
		return err
	}
	if err := q.NoteMessages(ctx, coredb.NoteMessagesParams{ID: chat, Unread: unread, SortTs: a.newest}); err != nil {
		return err
	}
	if a.own == nil || a.ownTs < activity {
		return nil
	}
	return readTo(ctx, q, chat, string(a.own.ID), string(a.own.PartID))
}
