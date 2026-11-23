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
	"telephone.computer/core/store"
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
// content's media fields in upstream's own encoding, including the marks for GIFs, voice notes and view limits.
// The media names the network's file by content URI. A voice note also carries its length and waveform. A location's
// media holds its geo URI, thumbnail info and the plain-text body with the pin's name, address and link. Its row text
// stays empty so the fallback stays out of timeline text and search. Markup reaches a row only through markup.Of.
func contentOf(c *event.MessageEventContent, raw map[string]any) (content, error) {
	return contentAs(c, c.URL != "" || c.File != nil, raw)
}

// contentAs is contentOf for content whose media, when hasMedia says it has some, may name none: a reply's copy of
// the message it replies to carries the media's kind and caption without the media.
func contentAs(c *event.MessageEventContent, hasMedia bool, raw map[string]any) (content, error) {
	if c.MsgType == event.MsgLocation {
		media, err := json.Marshal(&event.MessageEventContent{MsgType: c.MsgType, GeoURI: c.GeoURI,
			Info: mediaInfo(c.Info, false), Body: c.Body})
		return content{media: string(media)}, err
	}
	if !hasMedia {
		var formatted markup.HTML
		if c.Format == event.FormatHTML && c.FormattedBody != "" {
			formatted = markup.Of(c.FormattedBody)
		}
		return content{text: c.Body, markup: formatted}, nil
	}
	audio := c.MSC1767Audio
	if audio != nil && audio.Duration < 0 {
		audio = &event.MSC1767Audio{Waveform: audio.Waveform}
	}
	// bridgev2 passes the connector's extra info separately from the parsed file info.
	extraInfo, _ := raw["info"].(map[string]any)
	gif, _ := extraInfo[string(event.CapMsgGIF)].(bool)
	media, err := json.Marshal(&event.MessageEventContent{MsgType: c.MsgType, URL: c.URL, File: c.File,
		Info: mediaInfo(c.Info, c.MsgType == event.MsgVideo && gif), FileName: c.GetFileName(),
		MSC1767Audio: audio, MSC3245Voice: c.MSC3245Voice, BeeperViewLimited: c.BeeperViewLimited})
	if err != nil {
		return content{}, err
	}
	var formatted markup.HTML
	if caption := c.GetFormattedCaption(); caption != "" {
		formatted = markup.Of(caption)
	}
	return content{text: c.GetCaption(), markup: formatted, media: string(media)}, nil
}

// mediaInfo folds the raw GIF mark into the typed file info and keeps a negative length as none. bridgev2 keeps
// the file info it passed, so a copy takes the changes.
func mediaInfo(info *event.FileInfo, gif bool) *event.FileInfo {
	if info == nil && !gif {
		return nil
	}
	var kept event.FileInfo
	if info != nil {
		kept = *info
	}
	kept.Duration = max(0, kept.Duration)
	kept.MauGIF = kept.MauGIF || gif
	return &kept
}

// quoted is a reply's copy of the message it replies to, as its row holds it: its sender, a person on the network or
// the user, and its content.
type quoted struct {
	sender string
	fromMe bool
	body   content
}

// quotedOf is the copy of its target that a reply's content carries, or none: the one its network sent with it, which
// bridgev2 puts in m.in_reply_to with its sender (a carried patch in third_party/patches until upstream takes it). It
// is read here at the Matrix side's boundary: one that does not decode is none, so the reply still arrives, and quotes
// its target once the phone holds it. Its sender is the user, a ghost, or no one this side knows.
func quotedOf(c *event.MessageEventContent) (quoted, error) {
	if c.RelatesTo == nil {
		return quoted{}, nil
	}
	reply := c.RelatesTo.InReplyTo
	copied, err := reply.GetQuote()
	if err != nil || copied == nil {
		return quoted{}, nil
	}
	body, err := contentAs(copied, copied.MsgType.IsMedia(), nil)
	if err != nil {
		return quoted{}, err
	}
	if reply.BeeperQuoteSender == UserID {
		return quoted{fromMe: true, body: body}, nil
	}
	sender, _ := ghostOf(reply.BeeperQuoteSender)
	return quoted{sender: string(sender), body: body}, nil
}

// replyToPart is the part of its target that a reply names, as its row keeps it: none, NULL, where bridgev2 names
// none, so the reply quotes the target's first part, as GetFirstOrSpecificPartByID finds it.
func replyToPart(part *networkid.PartID) sql.NullString {
	if part == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: string(*part), Valid: true}
}

// errNoChat is a part for a chat whose row is gone, such as one the user deleted while bridgev2 kept its portal.
var errNoChat = errors.New("no such chat")

// editPart replaces a part's content with an edit's new content.
func editPart(ctx context.Context, q *coredb.Queries, target eventRef, c *event.MessageEventContent, raw map[string]any,
	editedMs int64,
) error {
	if c.NewContent != nil {
		c = c.NewContent
		raw, _ = raw["m.new_content"].(map[string]any)
	}
	body, err := contentOf(c, raw)
	if err != nil {
		return err
	}
	return q.EditPart(ctx, coredb.EditPartParams{ChatID: target.chat, SourceID: sourceID(target.message),
		Part: target.part, Text: body.text, Markup: body.markup, MediaJson: body.media, EditedTs: editedMs})
}

// redact deletes what an event id names: a message part for everyone, with every reply's copy of its message, or a
// reaction. A message the chat never held names its first part's event id still (a carried bridgev2 patch in
// third_party/patches until upstream takes it), so its replies forget their copies of it.
func redact(ctx context.Context, q *coredb.Queries, target eventRef) error {
	switch target.kind {
	case partEvent:
		if err := q.DeletePart(ctx, coredb.DeletePartParams{ChatID: target.chat, SourceID: sourceID(target.message),
			Part: target.part}); err != nil {
			return err
		}
		return q.ForgetCopiesOf(ctx, coredb.ForgetCopiesOfParams{ChatID: target.chat,
			ReplyTo: string(target.message)})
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
// code alone (reasonOf): the status's message and error can quote the network's text. Either answer lets the send go
// from the outbox. One that reached no network, as its login was not logged in, waits for the login to connect. Any
// other status changes nothing.
func sendOutcome(ctx context.Context, q *coredb.Queries, send eventRef, ms *bridgev2.MessageStatus,
	named id.EventID,
) error {
	pending, waiting := store.InFlight()
	if ms.Status != event.MessageStatusSuccess && errors.Is(ms.InternalError, bridgev2.ErrNotLoggedIn) {
		// bridgev2 found the login not logged in and handed the send to no network: it waits for the login to
		// connect, still the outbox's (Connector.flush).
		return q.WaitSend(ctx, coredb.WaitSendParams{Waiting: waiting, Rowid: send.rowid, Pending: pending})
	}
	var failed corev1.MessageStatus
	switch ms.Status {
	case event.MessageStatusSuccess:
		part, ok := eventOf(named)
		if !ok || part.kind != partEvent || part.chat != send.chat {
			return errUnnamedSend
		}
		if err := q.SentPart(ctx, coredb.SentPartParams{SourceID: sourceID(part.message), Part: part.part,
			Sent: corev1.MessageStatus_MESSAGE_STATUS_SENT, Rowid: send.rowid, ChatID: send.chat, Pending: pending,
			Waiting: waiting}); err != nil {
			return err
		}
		return q.ReleaseSend(ctx, send.rowid)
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
	if err := q.FailPart(ctx, coredb.FailPartParams{Status: failed, Failure: string(reasonOf(ms.ErrorReason)),
		Rowid: send.rowid, ChatID: send.chat, Pending: pending, Waiting: waiting}); err != nil {
		return err
	}
	return q.ReleaseSend(ctx, send.rowid)
}

// reasonOf is why a send failed as its row keeps it: one of mautrix's reason codes, the closed set the apps know. A
// connector may set any string as the reason, which could quote the network's text, so any other is the generic
// code; so is none. The switch names every code mautrix declares, so the exhaustive lint fails on one it adds until it
// is listed here.
func reasonOf(reason event.MessageStatusReason) event.MessageStatusReason {
	switch reason {
	case event.MessageStatusGenericError, event.MessageStatusUnsupported, event.MessageStatusUndecryptable,
		event.MessageStatusTooOld, event.MessageStatusNetworkError, event.MessageStatusNoPermission,
		event.MessageStatusBridgeUnavailable:
		return reason
	default:
		return event.MessageStatusGenericError
	}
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

// arrivals are the parts a write adds to a chat, which move its unread count and last activity.
type arrivals struct {
	chat int64
	// before is where the chat's timeline ended before the write: its newest message's time and its last seq. Every
	// part the write adds is after it, and every part the chat held is at or before it.
	before coredb.ChatEndRow
	newest int64
	// own is the newest part written that the user sent, if any, and ownTs its sort time.
	own   *database.Message
	ownTs int64
}

// arrivalsIn starts a write of parts to a chat, which must exist: a part for a chat whose row is gone has nowhere to
// go.
func arrivalsIn(ctx context.Context, q *coredb.Queries, chat int64) (arrivals, error) {
	end, err := q.ChatEnd(ctx, chat)
	if errors.Is(err, sql.ErrNoRows) {
		return arrivals{}, errNoChat
	}
	return arrivals{chat: chat, before: end}, err
}

// insert writes a message part bridgev2 sent, unless the chat holds it already, and counts it. fromMe is bridgev2's
// decision that the user's own login sent it, from this device or another.
func (a *arrivals) insert(ctx context.Context, q *coredb.Queries, meta *database.Message,
	c *event.MessageEventContent, raw map[string]any, fromMe bool,
) error {
	body, err := contentOf(c, raw)
	if err != nil {
		return err
	}
	quote, err := quotedOf(c)
	if err != nil {
		return err
	}
	if quote != (quoted{}) {
		// A reply to a message the chat holds deleted for everyone, live or in history that fills a gap after the
		// delete, keeps no copy of it, as redact leaves the replies that came before.
		gone, err := q.HoldsDeleted(ctx, coredb.HoldsDeletedParams{ChatID: a.chat,
			SourceID: sourceID(meta.ReplyTo.MessageID)})
		if err != nil {
			return err
		}
		if gone {
			quote = quoted{}
		}
	}
	status := corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	if fromMe {
		status = corev1.MessageStatus_MESSAGE_STATUS_SENT
	}
	_, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: a.chat, SourceID: sourceID(meta.ID),
		Part: string(meta.PartID), SortTs: meta.Timestamp.UnixMilli(), Sender: string(meta.SenderID), FromMe: fromMe,
		Text: body.text, Markup: body.markup, ReplyTo: string(meta.ReplyTo.MessageID),
		ReplyToPart: replyToPart(meta.ReplyTo.PartID), MediaJson: body.media,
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

// note adds the new messages to the chat's unread count, those received after where its timeline ended before the
// write (coredb's UnreadAfter), and moves its last activity. Older parts are history the user saw before. A part the
// user sent, from any device, reads the chat up to it, as the source apps do.
func (a *arrivals) note(ctx context.Context, q *coredb.Queries) error {
	if a.newest == 0 {
		return nil
	}
	unread, err := q.UnreadAfter(ctx, coredb.UnreadAfterParams{ChatID: a.chat, SortTs: a.before.SortTs,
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
	return readTo(ctx, q, a.chat, string(a.own.ID), string(a.own.PartID))
}
