package bridge

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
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
	"telephone.computer/shared/sensitive"
)

// The outbox's door (RFC §5.3, outgoing): each thing the user does in a chat reaches its network as the Matrix event
// a Matrix client would send for it, queued for bridgev2 (Bridge.QueueMatrixEvent), which hands it to the network's
// connector. What the network answered comes back through SendMessageStatus, keyed by the event's id.

// OutboxText is a message the user sends from this device: what they wrote, or a file with what they wrote as its
// caption.
type OutboxText struct {
	// Body is what the user wrote, sent as written: the file's caption, or "" for none, when it has a file.
	Body string
	// File is the file it sends, or nil for a text message.
	File *OutboxFile
	// ReplyTo is the message part it replies to, or the zero OutboxPart.
	ReplyTo OutboxPart
	// At is when the user sent it.
	At time.Time
}

// OutboxFile is a file the user sends from this device: a photo, a video, an audio message or any other file. The
// core stages it in the outbox's media directory (WriteStaged), and the outbox reads it from there each time it
// dispatches the send (openStaged), so it stays there until the send leaves the outbox.
type OutboxFile struct {
	// Kind is the message's: event.MsgImage, MsgVideo, MsgAudio or MsgFile.
	Kind event.MessageType
	// Staged is the file's name in the media directory, as WriteStaged made it. The outbox deletes the file once its send
	// leaves the outbox, so a file goes with one send (errStagedTwice).
	Staged string
	// Name is the file's name as the chat shows it, and Mime its media type.
	Name, Mime string
	// Width and Height are a photo's or a video's size in pixels, and Duration a video's or an audio message's length;
	// each zero when unknown.
	Width, Height int
	Duration      time.Duration
	// Voice is an audio message the user recorded in the app, which the chat plays as a voice note.
	Voice bool
}

// buildMessageContent returns the Matrix content of the file sent with caption from media, as a Matrix client sends
// one: its body the caption, or the file's name when it has none, and its media named by the staged file's content URI
// (formatFileURI). Its size is the file's as it stands now. A file openStaged refuses has none.
func (f *OutboxFile) buildMessageContent(media, caption string) (*event.MessageEventContent, error) {
	file, err := openStaged(media, f.Staged)
	if err != nil {
		return nil, err
	}
	stat, err := file.Stat()
	if err := errors.Join(err, file.Close()); err != nil {
		return nil, err
	}
	c := &event.MessageEventContent{MsgType: f.Kind, Body: caption, FileName: f.Name, URL: formatFileURI(f.Staged),
		Info: &event.FileInfo{MimeType: f.Mime, Size: int(stat.Size()), Width: f.Width, Height: f.Height,
			Duration: int(f.Duration.Milliseconds())}}
	if caption == "" {
		c.Body = f.Name
	}
	if f.Voice {
		c.MSC3245Voice = &event.MSC3245Voice{}
		c.MSC1767Audio = &event.MSC1767Audio{Duration: int(f.Duration.Milliseconds())}
	}
	return c, nil
}

// OutboxPart is a message part, by the message and part ids its row holds.
type OutboxPart struct {
	Message, Part string
}

// BuildOutboxPart returns the message part a timeline row's key names as the outbox names one.
func BuildOutboxPart(part store.MessagePart) OutboxPart {
	return OutboxPart{Message: part.Message, Part: part.Part}
}

// SendViaOutbox writes text as a pending row of chat at once, claimed by the outbox, with the chat moved to the top and
// read up to the row (writeOwnPart) and its draft removed in the same transaction, since the send is what the user
// drafted there, then queues its message event under the event id its network mints for it (generateSendEventID),
// which the row keeps as its command id, and returns the row's rowid. The row's status moves as the network answers
// (writeSendOutcome), which lets the claim go; a claim the process dies holding makes the send unknown at the next
// start (store.Open). A send bridgev2 did not take leaves the row pending and unclaimed, and
// returns the error.
//
// A send whose login the outbox holds (outboxHolds) waits for it to connect, handed to no one, as does one whose login
// bridgev2 found not logged in (writeSendOutcome, flushWaitingSends); and a later send to its chat waits behind it, so
// the chat's sends reach the network in the order the user made them.
//
// The row's sender is the user's id on the network in the chat, as the chat's rows hold it (coredb's FindOwnSender),
// since bridgev2 names the user by no id of the network's: "" in a chat whose rows hold no message the user sent from
// another device.
func (c *Connector) SendViaOutbox(ctx context.Context, chat int64, text OutboxText) (int64, error) {
	var replyPart *networkid.PartID
	if text.ReplyTo.Message != "" {
		part := networkid.PartID(text.ReplyTo.Part)
		replyPart = &part
	}
	body := rowContent{kind: corev1.RowKind_ROW_KIND_MESSAGE, text: text.Body}
	if text.File != nil {
		file, err := text.File.buildMessageContent(c.media, text.Body)
		if err == nil {
			body, err = buildContent(file, nil)
		}
		if err != nil {
			// The error can quote the file's path, which can hold its name.
			return 0, fmt.Errorf("send: %w", sensitive.WrapErr(err))
		}
	}
	pending, waiting := store.ReadOutboxStatuses()
	sendID := c.generateSendEventID(chat)
	var rowid int64
	var login networkid.UserLoginID
	status := pending
	if err := c.write(ctx, "send", func(q *coredb.Queries) error {
		sender, err := q.FindOwnSender(ctx, chat)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		account, err := q.ReadChatAccount(ctx, chat)
		if err != nil {
			return err
		}
		login = networkid.UserLoginID(account.LoginID)
		// The hold is read in the write that claims the send, as SendBridgeStatus lets the login go in its own: a
		// connection that comes between finds the send waiting, and wakes the outbox.
		if c.holds.isHeld(login) {
			status = waiting
		}
		behind, err := q.HoldsWaitingSend(ctx, coredb.HoldsWaitingSendParams{ChatID: chat, Waiting: waiting})
		if err != nil {
			return err
		} else if behind {
			status = waiting
		}
		if text.File != nil {
			held, err := q.SendHoldsFile(ctx, string(formatFileURI(text.File.Staged)))
			if err != nil {
				return err
			} else if held {
				return errStagedTwice
			}
		}
		rowid, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SortTs: text.At.UnixMilli(),
			Sender: sender, FromMe: true, Text: body.text, MediaJson: body.media, ReplyTo: text.ReplyTo.Message,
			ReplyToPart: formatReplyPartID(replyPart), Status: status,
			CommandID: sql.NullString{String: string(sendID), Valid: true}, Kind: body.kind})
		if err != nil {
			return err
		}
		at, err := q.ReadSendPosition(ctx, rowid)
		if err != nil {
			return err
		}
		if err := writeOwnPart(ctx, q, chat, at.SortTs, at.Seq); err != nil {
			return err
		}
		// The sent text leaves the composer's draft in the commit that makes it a row, so no observer sees it as both.
		if err := q.DeleteDraft(ctx, chat); err != nil {
			return err
		}
		return q.ClaimSend(ctx, rowid)
	}); err != nil {
		return 0, err
	}
	if status == waiting {
		// It goes behind the chat's waiting sends, once the outbox lets its login go (flushWaitingSends).
		c.wakeOutbox(login)
		return rowid, nil
	}
	evt, err := buildMessageEvent(chat, sendID, body, text.ReplyTo, text.At)
	if err != nil {
		return rowid, err
	}
	return rowid, c.releaseIgnoredSend(ctx, rowid, c.dispatch(ctx, evt))
}

// generateSendEventID returns a new send's event id in chat: the message id its network gives it
// (GenerateTransactionID), under the prefix bridgev2 reads that id from. bridgev2 sends the message under that id and
// keeps it with the part it saves, so a repeat of the event, a re-dispatch or a retry, is answered with the part
// already sent; and one that comes before the part is saved reaches the network under the same id, for the network to
// drop.
func (c *Connector) generateSendEventID(chat int64) id.EventID {
	network := c.bridge.Network.(bridgev2.TransactionIDGeneratingNetwork)
	return id.EventID(database.NetworkTxnMXIDPrefix +
		string(network.GenerateTransactionID(UserID, formatChatRoomID(chat), event.EventMessage)))
}

// buildMessageEvent returns the message event of the user's send to chat, at a time, as its row holds it: its text, or
// its file with the text as its caption (OutboxFile.buildMessageContent), replying to a part, or to none for the zero
// OutboxPart. bridgev2 keys it by the send's event id, its row's command id (generateSendEventID).
func buildMessageEvent(chat int64, sendID id.EventID, body rowContent, replyTo OutboxPart, at time.Time) (*event.Event,
	error,
) {
	content := &event.MessageEventContent{MsgType: event.MsgText, Body: body.text}
	if body.media != "" {
		if err := json.Unmarshal([]byte(body.media), content); err != nil {
			// A decoder's error can quote the media it read.
			return nil, fmt.Errorf("send: %w", sensitive.WrapErr(err))
		}
		if content.Body = body.text; content.Body == "" {
			content.Body = content.FileName
		}
	}
	if replyTo.Message != "" {
		content.RelatesTo = (&event.RelatesTo{}).SetReplyTo(replyTo.formatEventID(chat))
	}
	return &event.Event{Type: event.EventMessage, ID: sendID, RoomID: formatChatRoomID(chat),
		Timestamp: at.UnixMilli(), Content: event.Content{Parsed: content}}, nil
}

// releaseIgnoredSend lets the send of a row go from the outbox if bridgev2 took no action on it (isIgnored): it reached
// no network, so its row stays pending, and it goes even when the send's context has ended, as it has for a send that
// waited at the door past it. Any other answer, a refusal too, reached the row as the send's message status.
func (c *Connector) releaseIgnoredSend(ctx context.Context, rowid int64, res bridgev2.EventHandlingResult) error {
	if !isIgnored(res) {
		return nil
	}
	ctx = context.WithoutCancel(ctx)
	err := c.commitThenDeleteStaged(ctx, c.write, "send", func(q *coredb.Queries) ([]string, error) {
		staged, err := releaseFromOutbox(ctx, q, rowid)
		return []string{staged}, err
	})
	return errors.Join(fmt.Errorf("send: %w", errNotQueued), err)
}

// releaseFromOutbox lets a send go from the outbox (coredb's ReleaseSend) and takes its staged file's content URI out
// of its row, and returns the file's name in the media directory, or "" for none, for the caller to delete once the
// transaction has committed (Connector.deleteStaged).
func releaseFromOutbox(ctx context.Context, q *coredb.Queries, rowid int64) (string, error) {
	staged, err := readStagedName(ctx, q, rowid)
	if err != nil {
		return "", err
	}
	if err := q.UnnameSendFile(ctx, rowid); err != nil {
		return "", err
	}
	return staged, q.ReleaseSend(ctx, rowid)
}

// isIgnored reports whether bridgev2 took no action on an event: it answers EventHandlingResultIgnored, which counts as
// a success, for a room it holds no portal of, and the outbox's door answers it for an event whose context ended before
// its turn; or it answered neither a success, a queueing nor an error. An ignored answer that names an event is no
// such answer: bridgev2 has the event already (a message it sent, a reaction the user's already holds), and has sent
// its success status.
func isIgnored(res bridgev2.EventHandlingResult) bool {
	return res.Ignored && res.EventID == "" || !res.Success && !res.Queued && res.Error == nil
}

// errUnnamedRow is a send's row that keeps no event id to send it under (generateSendEventID): sending it under a new
// one could send it twice.
var errUnnamedRow = errors.New("a send's row keeps no command id")

// errHeld ends a flush whose login the outbox holds again (outboxHolds).
var errHeld = errors.New("the outbox holds the login's sends")

// outboxReport captures what a login last reported for dispatch. Zero means it has reported no state, so the report
// neither holds its sends nor releases waiting sends.
type outboxReport uint8

const (
	reportWaiting outboxReport = iota + 1
	reportConnected
	reportSignedOut
)

// outboxHolds is, per login, whether the outbox holds the login's sends rather than hand them to bridgev2: a client
// that is not connected answers a send it is handed with a retryable failure, since bridgev2 calls a login logged in
// while its tokens are valid, connected or not (NetworkAPI.IsLoggedIn). Two things hold a login, kept apart:
//   - reported records the login's last state relevant to dispatch (SendBridgeStatus). A login it does not name has
//     reported no state yet and is not held by it: bridgev2 refuses its sends while it is not logged in, and they wait
//     (writeSendOutcome).
//   - parked are the logins the lifecycle disconnected (HoldOutbox) and has not connected since (ReleaseOutbox). A
//     disconnect reports no state, and bridgev2 delivers a state after the call that sent it, retrying one this side
//     failed to write, so a Connected can land after the lifecycle ended that connection: a parked login stays held
//     whatever it reports.
type outboxHolds struct {
	sync.Mutex
	reported map[networkid.UserLoginID]outboxReport
	parked   map[networkid.UserLoginID]bool
}

// newOutboxHolds returns holds that hold no login.
func newOutboxHolds() outboxHolds {
	return outboxHolds{reported: map[networkid.UserLoginID]outboxReport{}, parked: map[networkid.UserLoginID]bool{}}
}

// HoldOutbox holds login's sends until the lifecycle connects it again (ReleaseOutbox): the lifecycle calls it once a
// connection it opened ends, since the client reports no state of that.
func (c *Connector) HoldOutbox(login networkid.UserLoginID) { c.holds.park(login) }

// ReleaseOutbox lets login's sends go once it reports itself connected: the lifecycle calls it just before it opens a
// connection, so the Connected that connection reports lets them go, and one delivered late before it does not.
func (c *Connector) ReleaseOutbox(login networkid.UserLoginID) { c.holds.release(login) }

// park marks login as disconnected by the lifecycle.
func (h *outboxHolds) park(login networkid.UserLoginID) {
	h.Lock()
	defer h.Unlock()
	h.parked[login] = true
}

// release clears the lifecycle's mark on login (park).
func (h *outboxHolds) release(login networkid.UserLoginID) {
	h.Lock()
	defer h.Unlock()
	delete(h.parked, login)
}

// setReported records login's last reported state for dispatch.
func (h *outboxHolds) setReported(login networkid.UserLoginID, report outboxReport) {
	h.Lock()
	defer h.Unlock()
	h.reported[login] = report
}

// isHeld reports whether the outbox holds login's sends.
func (h *outboxHolds) isHeld(login networkid.UserLoginID) bool {
	h.Lock()
	defer h.Unlock()
	return h.parked[login] || h.reported[login] == reportWaiting
}

// isLetGo reports whether the outbox lets login's sends go as the login reported: connected, or signed out, and not
// parked.
func (h *outboxHolds) isLetGo(login networkid.UserLoginID) bool {
	h.Lock()
	defer h.Unlock()
	report := h.reported[login]
	return (report == reportConnected || report == reportSignedOut) && !h.parked[login]
}

// isConnected also checks whether the lifecycle parked the login, since Disconnect reports no bridge state.
func (h *outboxHolds) isConnected(login networkid.UserLoginID) bool {
	h.Lock()
	defer h.Unlock()
	return h.reported[login] == reportConnected && !h.parked[login]
}

// wakeOutbox dispatches, in the background, the sends left waiting for login to connect (flushWaitingSends). The
// bridge's background context bounds it, so it ends as the bridge stops.
func (c *Connector) wakeOutbox(login networkid.UserLoginID) {
	go c.flushWaitingSends(c.bridge.BackgroundCtx, login)
}

// flushWaitingSends dispatches the sends left waiting for login to connect, each in its turn at the door, in the order
// the user made them: it takes the first, sets it pending again, and hands it to bridgev2. It stops once none waits,
// once one waits again, as the login is still not logged in, or once the outbox holds the login's sends again; the rest
// go at the next wake. The hold is read in the write that takes the send, the one SendBridgeStatus lets the login go
// in, so a connection that comes between finds the send still waiting and wakes the outbox again.
func (c *Connector) flushWaitingSends(ctx context.Context, login networkid.UserLoginID) {
	pending, waiting := store.ReadOutboxStatuses()
	for more := true; more; {
		more = false
		err := c.runInTurn(ctx, func() bool {
			var send coredb.FindNextWaitingSendRow
			err := c.write(ctx, "flush", func(q *coredb.Queries) (err error) {
				if c.holds.isHeld(login) {
					return errHeld
				}
				send, err = q.FindNextWaitingSend(ctx, coredb.FindNextWaitingSendParams{Network: c.readNetworkID(),
					LoginID: string(login), Waiting: waiting})
				if err != nil {
					return err
				}
				return q.ResumeSend(ctx, coredb.ResumeSendParams{Pending: pending, Rowid: send.Rowid, Waiting: waiting})
			})
			if err != nil {
				if !errors.Is(err, sql.ErrNoRows) && !errors.Is(err, errHeld) {
					c.log.ErrorContext(ctx, "a waiting send was not dispatched", logging.Attr.LogErrClass(err))
				}
				return false
			}
			var evt *event.Event
			if !send.CommandID.Valid {
				err = errUnnamedRow
			} else {
				evt, err = buildMessageEvent(send.ChatID, id.EventID(send.CommandID.String),
					rowContent{text: send.Text, media: send.MediaJson},
					OutboxPart{Message: send.ReplyTo, Part: send.ReplyToPart.String}, time.UnixMilli(send.SortTs))
			}
			if err != nil {
				// A row this side wrote that does not read back: no dispatch can send it.
				c.log.ErrorContext(ctx, "a waiting send was not dispatched", logging.Attr.LogErrClass(err))
				return false
			}
			res := c.handOver(ctx, evt)
			if err := c.releaseIgnoredSend(ctx, send.Rowid, res); err != nil {
				c.log.ErrorContext(ctx, "a waiting send was not dispatched", logging.Attr.LogErrClass(err))
			}
			more = !errors.Is(res.Error, bridgev2.ErrNotLoggedIn)
			return true
		})
		if err != nil {
			return
		}
	}
}

// errUnnamedReaction is a reaction bridgev2 handled that it named no reaction event for: it does with
// outgoing_message_re_id set.
var errUnnamedReaction = errors.New("bridgev2 named no reaction for a reaction the network took")

// ReactViaOutbox queues the user's reaction of emoji to a part of chat, at a time, and once the network has it, writes
// its row. bridgev2 keeps the reaction under the event id of the user's reaction to the part with the emoji id the
// network gives it (GenerateReactionEventID), as it keeps one that arrives, and answers that id, so the row is keyed as
// one that arrives is: by the sender and emoji id the network gave. The event's own id names nothing. A reaction that
// replaces the user's last, on a network where a sender has one reaction to a message, redacts the last through this
// side before bridgev2 answers, so the new row replaces the last.
func (c *Connector) ReactViaOutbox(ctx context.Context, chat int64, to OutboxPart, emoji string, at time.Time) error {
	res := c.dispatch(ctx, &event.Event{Type: event.EventReaction, ID: generateUnkeyedEventID(),
		RoomID: formatChatRoomID(chat), Timestamp: at.UnixMilli(), Content: event.Content{Parsed: &event.ReactionEventContent{
			RelatesTo: event.RelatesTo{Type: event.RelAnnotation, EventID: to.formatEventID(chat), Key: emoji},
		}}})
	if err := checkHandled("react", res); err != nil {
		return err
	} else if res.Ignored {
		// bridgev2 has the reaction already, and its row stands as the first made it.
		return nil
	}
	reaction, ok := parseEventID(res.EventID)
	if !ok || reaction.kind != reactionIDKind || reaction.chat != chat {
		return fmt.Errorf("react: %w", errUnnamedReaction)
	}
	return c.write(ctx, "react", func(q *coredb.Queries) error {
		return writeReaction(ctx, q, chat, &database.Reaction{MessageID: networkid.MessageID(reaction.message),
			SenderID: networkid.UserID(reaction.sender), EmojiID: networkid.EmojiID(reaction.emoji), Emoji: emoji,
			Timestamp: at}, nil, true)
	})
}

// OutboxReaction is one sender's reaction to a part, by what its row holds.
type OutboxReaction struct {
	To OutboxPart
	// Sender is the network's id of who reacted, and EmojiID the network's id of the reaction.
	Sender, EmojiID string
}

// UnreactViaOutbox queues the removal of the user's reaction to a part of chat at a time, the redaction of the event
// bridgev2 keeps it under, and once bridgev2 has handed it to the network, deletes its row: bridgev2 tells this side of
// no redaction the user sent.
func (c *Connector) UnreactViaOutbox(ctx context.Context, chat int64, r OutboxReaction, at time.Time) error {
	redacts := formatReactionEventID(chat, networkid.MessageID(r.To.Message), networkid.PartID(r.To.Part),
		networkid.UserID(r.Sender), networkid.EmojiID(r.EmojiID))
	reaction, _ := parseEventID(redacts)
	content := &event.RedactionEventContent{Redacts: redacts}
	if err := c.queueOutbox(ctx, "unreact", &event.Event{Type: event.EventRedaction, ID: generateUnkeyedEventID(),
		Redacts: redacts, RoomID: formatChatRoomID(chat), Timestamp: at.UnixMilli(),
		Content: event.Content{Parsed: content}}); err != nil {
		return err
	}
	return c.erase(ctx, "unreact", func(q *coredb.Queries) error { return writeRedaction(ctx, q, reaction, content, nil) })
}

// queueOutbox hands evt, the user's, to bridgev2 as Matrix delivers an event, and returns whether bridgev2 took it
// (checkHandled).
func (c *Connector) queueOutbox(ctx context.Context, what string, evt *event.Event) error {
	return checkHandled(what, c.dispatch(ctx, evt))
}

// checkHandled returns an error unless bridgev2 took an event, as it answered. An error bridgev2 returns can quote what
// it was handed, the network's ids and the user's words among it, so checkHandled returns it as a sensitive.Err: it
// prints as sensitive.Redacted, and errors.Is still sees it, so the apps get its kind, never its text.
func checkHandled(what string, res bridgev2.EventHandlingResult) error {
	switch {
	case res.Error != nil:
		return fmt.Errorf("%s: %w", what, sensitive.WrapErr(res.Error))
	case isIgnored(res):
		return fmt.Errorf("%s: %w", what, errNotQueued)
	}
	return nil
}

// dispatch hands evt to bridgev2 as the user's (handOver). A message event goes in its turn at the door (runInTurn);
// one whose context ends before its turn is handed to no one, and bridgev2's answer is that it took no action.
func (c *Connector) dispatch(ctx context.Context, evt *event.Event) bridgev2.EventHandlingResult {
	if evt.Type.Class != event.MessageEventType {
		return c.handOver(ctx, evt)
	}
	var res bridgev2.EventHandlingResult
	if err := c.runInTurn(ctx, func() bool { res = c.handOver(ctx, evt); return true }); err != nil {
		return bridgev2.EventHandlingResultIgnored
	}
	return res
}

// handOver hands evt to bridgev2 as the user's, as Matrix delivers an event: a room event is sent by UserID, and an
// ephemeral one, such as a receipt, names its user in its content.
func (c *Connector) handOver(ctx context.Context, evt *event.Event) bridgev2.EventHandlingResult {
	if evt.Type.Class != event.EphemeralEventType {
		evt.Sender = UserID
	}
	return c.bridge.QueueMatrixEvent(ctx, evt)
}

// sendGap is C130's human pace at the outbox's door: what the user sends to a chat (a message, a reaction, an edit or
// a delete) goes to the network no sooner than this after the last began, across every chat of the bridge. The number
// is ours: C130 names no figure, and Beeper publishes none.
const sendGap = time.Second

// runInTurn runs send in its turn at the outbox's door (C130): one at a time, each no sooner than sendGap after the
// last that sent anything began, so a send after a quiet spell goes at once. send reports whether it sent anything.
// runInTurn returns the context's error, having run nothing, if the context ends first.
func (c *Connector) runInTurn(ctx context.Context, send func() bool) error {
	var next time.Time
	select {
	case next = <-c.turn:
	case <-ctx.Done():
		return ctx.Err()
	}
	// The turn goes back however this returns, a panicking send too, so no later send waits for it forever.
	defer func() { c.turn <- next }()
	if wait := time.Until(next); wait > 0 {
		timer := time.NewTimer(wait)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	began := time.Now()
	if send() {
		next = began.Add(sendGap)
	}
	return nil
}

// formatEventID is the event id of the part, as bridgev2 names it in a relation.
func (p OutboxPart) formatEventID(chat int64) id.EventID {
	return formatPartEventID(chat, networkid.MessageID(p.Message), networkid.PartID(p.Part))
}
