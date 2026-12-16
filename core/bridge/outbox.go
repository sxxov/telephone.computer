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
// dispatches the send (openStaged), a Retry's included, so it stays there until the send is sent or fails for good.
type OutboxFile struct {
	// Kind is the message's: event.MsgImage, MsgVideo, MsgAudio or MsgFile.
	Kind event.MessageType
	// Staged is the file's name in the media directory, as WriteStaged made it. The send takes the file under a name of
	// its own (takeStaged), which its row names, and the outbox deletes it once the send is sent or fails for good, so a
	// file goes with one send (errStagedTwice).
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

// SendViaOutbox claims the send before its chat worker can start. The row, draft removal and new chat position
// commit together, and the worker uses the bridge's lifetime so the RPC can end before the network answers. A file
// send first takes its staged file (takeStaged), and a send refused after that deletes the file it took.
func (c *Connector) SendViaOutbox(ctx context.Context, chat int64, text OutboxText) (rowid int64, err error) {
	var replyPart *networkid.PartID
	if text.ReplyTo.Message != "" {
		part := networkid.PartID(text.ReplyTo.Part)
		replyPart = &part
	}
	sendID := c.generateSendEventID(chat)
	body := rowContent{kind: corev1.RowKind_ROW_KIND_MESSAGE, text: text.Body}
	if text.File != nil {
		var taken string
		if taken, err = c.takeStaged(ctx, text.File.Staged, sendID); err != nil {
			return 0, fmt.Errorf("send: %w", err)
		}
		// The deferred delete reads the function's err, so every refusal below, the write's too, assigns it.
		defer func() {
			if err != nil {
				c.deleteStaged(ctx, taken)
			}
		}()
		file := *text.File
		file.Staged = taken
		var content *event.MessageEventContent
		content, err = file.buildMessageContent(c.media, text.Body)
		if err == nil {
			body, err = buildContent(content, nil)
		}
		if err != nil {
			// The error can quote the file's path, which can hold its name.
			return 0, fmt.Errorf("send: %w", sensitive.WrapErr(err))
		}
	}
	var login networkid.UserLoginID
	var status corev1.MessageStatus
	c.workers.Lock()
	defer c.workers.Unlock()
	// The reply drops the options held for the message it answers (reply_options_reply), so the write erases then.
	if err := c.writeOrErase(ctx, "send", func(q *coredb.Queries) (dropped bool, err error) {
		sender, err := q.FindOwnSender(ctx, chat)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return false, err
		}
		if status, login, err = c.decideOutboxClaimState(ctx, q, chat); err != nil {
			return false, err
		}
		if dropped, err = holdsReplyOptions(ctx, q, chat, text.ReplyTo.Message); err != nil {
			return false, err
		}
		rowid, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SortTs: text.At.UnixMilli(),
			Sender: sender, FromMe: true, Text: body.text, MediaJson: body.media, ReplyTo: text.ReplyTo.Message,
			ReplyToPart: formatReplyPartID(replyPart), Status: status,
			CommandID: sql.NullString{String: string(sendID), Valid: true}, Kind: body.kind})
		if err != nil {
			return false, err
		}
		at, err := q.ReadSendPosition(ctx, rowid)
		if err != nil {
			return false, err
		}
		if err := writeOwnPart(ctx, q, chat, at.SortTs, at.Seq); err != nil {
			return false, err
		}
		// The sent text leaves the composer's draft in the commit that makes it a row, so no observer sees it as both.
		if err := q.DeleteDraft(ctx, chat); err != nil {
			return false, err
		}
		return dropped, q.ClaimSend(ctx, coredb.ClaimSendParams{CommandID: string(sendID), ChatID: chat,
			MessageRowid: sql.NullInt64{Int64: rowid, Valid: true}, Kind: corev1.CommandKind_COMMAND_KIND_SEND,
			State: status})
	}); err != nil {
		return 0, err
	}
	if pending, _ := store.ReadOutboxStatuses(); status == pending {
		c.startChatWorker(chat, login)
	}
	return rowid, nil
}

// decideOutboxClaimState returns the state a claim on a command to chat takes, and the chat's login: waiting while the
// outbox holds the login's sends or the chat holds a waiting command, which the claim goes behind, and pending otherwise.
// The caller holds the workers lock, which the decision stands under until the claim commits.
func (c *Connector) decideOutboxClaimState(ctx context.Context, q *coredb.Queries, chat int64) (
	corev1.MessageStatus, networkid.UserLoginID, error,
) {
	pending, waiting := store.ReadOutboxStatuses()
	account, err := q.ReadChatAccount(ctx, chat)
	if err != nil {
		return 0, "", err
	}
	login := networkid.UserLoginID(account.LoginID)
	if c.workers.closed || c.holds.isHeld(login) {
		return waiting, login, nil
	}
	behind, err := q.HoldsWaitingCommand(ctx, coredb.HoldsWaitingCommandParams{ChatID: chat,
		Read: corev1.CommandKind_COMMAND_KIND_READ, Waiting: waiting})
	if err != nil {
		return 0, "", err
	} else if behind {
		return waiting, login, nil
	}
	return pending, login, nil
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

// buildOutboxMessageEvent reconstructs the event from the claimed row. It uses the stored command ID so a resumed
// send has the same identity, and the text column supplies the caption for an attachment.
func buildOutboxMessageEvent(chat int64, sendID id.EventID, body rowContent, replyTo OutboxPart, at time.Time) (
	*event.Event, error,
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

// releaseFromOutbox lets a send go from the outbox (coredb's ReleaseSend) and takes its staged file's content URI out
// of its row, and returns the file's name in the media directory, or "" for none, for the caller to delete once the
// transaction has committed (Connector.deleteStaged).
func releaseFromOutbox(ctx context.Context, q *coredb.Queries, rowid int64) (string, error) {
	staged, err := readStagedName(ctx, q, rowid)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	var syntax *json.SyntaxError
	var wrongType *json.UnmarshalTypeError
	if err != nil && !errors.As(err, &syntax) && !errors.As(err, &wrongType) {
		return "", err
	}
	// A damaged media reference cannot name a file reliably. The next sweep deletes its unclaimed file.
	if err := q.UnnameSendFile(ctx, rowid); err != nil {
		return "", err
	}
	return staged, q.ReleaseSend(ctx, rowid)
}

// isIgnored excludes an ignored answer naming a saved event: bridgev2 already has that event.
func isIgnored(res bridgev2.EventHandlingResult) bool {
	return res.Ignored && res.EventID == "" || !res.Success && !res.Queued && res.Error == nil
}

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
//
// The workers lock protects the holds so a change cannot race with claiming or taking the next send.
type outboxHolds struct {
	reported map[networkid.UserLoginID]outboxReport
	parked   map[networkid.UserLoginID]bool
}

func newOutboxHolds() outboxHolds {
	return outboxHolds{reported: map[networkid.UserLoginID]outboxReport{}, parked: map[networkid.UserLoginID]bool{}}
}

// HoldOutbox holds login's sends until the lifecycle connects it again (ReleaseOutbox): the lifecycle calls it once a
// connection it opened ends, since the client reports no state of that.
func (c *Connector) HoldOutbox(login networkid.UserLoginID) {
	c.workers.Lock()
	defer c.workers.Unlock()
	c.holds.parked[login] = true
}

// ReleaseOutbox lets login's sends go once it reports itself connected: the lifecycle calls it just before it opens a
// connection, so the Connected that connection reports lets them go, and one delivered late before it does not.
func (c *Connector) ReleaseOutbox(login networkid.UserLoginID) {
	c.workers.Lock()
	defer c.workers.Unlock()
	delete(c.holds.parked, login)
}

// WakeOutbox lets go the lifecycle's hold on login (HoldOutbox) and hands its waiting sends over: the lifecycle calls
// it once it has proved the login connected. A reset reconnects with no call of the lifecycle's to release the login
// first, and its Connected can repeat the last state, which bridgev2 then drops, so no reported state lets a parked
// login go there. Should the login last have reported itself not connected, its sends go when it reports Connected.
func (c *Connector) WakeOutbox(ctx context.Context, login networkid.UserLoginID) error {
	c.workers.Lock()
	defer c.workers.Unlock()
	delete(c.holds.parked, login)
	return c.wakeConnectedWorkers(ctx, login)
}

// isHeld reports whether the outbox holds login's sends.
func (h *outboxHolds) isHeld(login networkid.UserLoginID) bool {
	return h.parked[login] || h.reported[login] == reportWaiting
}

// isLetGo reports whether the outbox lets login's sends go as the login reported: connected, or signed out, and not
// parked.
func (h *outboxHolds) isLetGo(login networkid.UserLoginID) bool {
	report := h.reported[login]
	return (report == reportConnected || report == reportSignedOut) && !h.parked[login]
}

// isConnected also checks whether the lifecycle parked the login, since Disconnect reports no bridge state.
func (h *outboxHolds) isConnected(login networkid.UserLoginID) bool {
	return h.reported[login] == reportConnected && !h.parked[login]
}

// ReactViaOutbox queues the user's reaction of emoji to a part of chat, at a time, as a command of the chat, which the
// timeline draws as the user's reaction from the tap (storedReaction) and which survives the process. The chat's
// worker hands it over in its turn among the chat's commands, and once the network has it, writes its row
// (writeReactionOutcome).
func (c *Connector) ReactViaOutbox(ctx context.Context, chat int64, to OutboxPart, emoji string, at time.Time) error {
	return c.claimReaction(ctx, "react", chat, corev1.CommandKind_COMMAND_KIND_REACT,
		storedReaction{Message: to.Message, Part: to.Part, Emoji: emoji, At: at.UnixMilli()})
}

// UnreactViaOutbox queues the user's taking back of their reaction of emoji to a part of chat, at a time, from whichever
// device they reacted: the timeline stops drawing it at once, and the reaction it takes back is the one the user then
// has (takeReaction), so a reaction still on its way is taken back once the network has it. Once bridgev2 has handed
// the redaction to the network, the reaction's row goes.
func (c *Connector) UnreactViaOutbox(ctx context.Context, chat int64, to OutboxPart, emoji string, at time.Time) error {
	return c.claimReaction(ctx, "unreact", chat, corev1.CommandKind_COMMAND_KIND_UNREACT,
		storedReaction{Message: to.Message, Part: to.Part, Emoji: emoji, At: at.UnixMilli()})
}

// queueOutbox hands evt, the user's, to bridgev2 as Matrix delivers an event, and returns whether bridgev2 took it
// (checkHandled).
func (c *Connector) queueOutbox(ctx context.Context, what string, evt *event.Event) error {
	return checkHandled(what, c.handOver(ctx, evt))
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

// formatEventID is the event id of the part, as bridgev2 names it in a relation.
func (p OutboxPart) formatEventID(chat int64) id.EventID {
	return formatPartEventID(chat, networkid.MessageID(p.Message), networkid.PartID(p.Part))
}
