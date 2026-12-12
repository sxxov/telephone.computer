package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
)

// errReadNotConnected is a read command that is not handed over now: its login is not connected or the outbox closed.
var errReadNotConnected = errors.New("the outbox holds reads")

// readEvent is what a chat's read command keeps in the outbox: the message and part the chat is read up to, and when
// the user read it.
type readEvent struct {
	Message string `json:"message"`
	Part    string `json:"part"`
	At      int64  `json:"at"`
}

// formatReadCommandID names a chat's read command, so a newer read of the chat replaces it where it stands: the
// network is told where a chat is read up to, never each read on the way.
func formatReadCommandID(chat int64) string {
	return "read:" + strconv.FormatInt(chat, 10)
}

// ReadViaOutbox is the user's read of a chat in this app up to a part, the message and part ids its row holds, at a
// time. It reads the chat's rows as a read on another device does (writeReadToPart) and keeps the read as the chat's
// one read command, which a newer read replaces. A login that is connected has the command handed over at once, off
// the caller's turn; any other keeps it until its next wake (startChatReadSender). A read up to a row the network does
// not hold, as a send it has not taken, names no part: the chat is read on this phone to its end and the network is
// told nothing.
func (c *Connector) ReadViaOutbox(ctx context.Context, chat int64, message, part string, at time.Time) error {
	var login networkid.UserLoginID
	c.workers.Lock()
	defer c.workers.Unlock()
	err := c.write(ctx, "read", func(q *coredb.Queries) error {
		if err := writeReadToPart(ctx, q, chat, message, part); err != nil || message == "" {
			return err
		}
		account, err := q.ReadChatAccount(ctx, chat)
		if err != nil {
			return err
		}
		login = networkid.UserLoginID(account.LoginID)
		stored, err := json.Marshal(readEvent{Message: message, Part: part, At: at.UnixMilli()})
		if err != nil {
			return err
		}
		return q.WriteChatRead(ctx, coredb.WriteChatReadParams{CommandID: formatReadCommandID(chat), ChatID: chat,
			Read: corev1.CommandKind_COMMAND_KIND_READ, Event: string(stored),
			Waiting: corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK})
	})
	if err != nil || message == "" {
		return err
	}
	c.startChatReadSender(chat, login)
	return nil
}

// startChatReadSender starts handing a chat's read command over, unless its login has not reported a connection, is
// parked or the outbox is closed, or a reader of the chat is running, which takes the newest read when it is done with
// the one in hand. A login that has reported nothing yet is not connected: bridgev2 refuses a receipt for a login not
// logged in without a word, and its answer is Success, so such a read would be released and lost. The caller holds
// the workers lock, which decides this and a reader's last look for a command in one step, so no read is left to wait.
func (c *Connector) startChatReadSender(chat int64, login networkid.UserLoginID) {
	if c.workers.closed || !c.holds.isConnected(login) || c.workers.readers[chat] {
		return
	}
	c.workers.readers[chat] = true
	c.workers.running.Go(func() { c.sendChatRead(c.bridge.BackgroundCtx, chat, login) })
}

// sendChatRead hands a chat's read command to bridgev2 as Matrix delivers a receipt, an ephemeral one of the part's
// event, which bridgev2 gives the login's client as the read of that exact message, and lets the command go once
// bridgev2 has answered. bridgev2 reports no answer from the network (a read it refused is logged there), so the login
// being connected is what makes a read taken. A read made while this one was in hand replaces its command, and is
// handed over next. A read bridgev2 does not take stays for the next wake.
func (c *Connector) sendChatRead(ctx context.Context, chat int64, login networkid.UserLoginID) {
	for {
		stored, ok := c.takeChatRead(ctx, chat, login)
		if !ok {
			return
		}
		if err := c.handOverRead(ctx, chat, stored); err != nil {
			c.log.ErrorContext(ctx, "a read was not handed over", logging.Attr.LogErrClass(err))
			c.workers.Lock()
			delete(c.workers.readers, chat)
			c.workers.Unlock()
			return
		}
		err := c.write(context.WithoutCancel(ctx), "release read", func(q *coredb.Queries) error {
			return q.ReleaseChatRead(context.WithoutCancel(ctx), coredb.ReleaseChatReadParams{ChatID: chat,
				Read: corev1.CommandKind_COMMAND_KIND_READ, Event: stored})
		})
		if err != nil {
			c.log.ErrorContext(ctx, "a read was not released", logging.Attr.LogErrClass(err))
			c.workers.Lock()
			delete(c.workers.readers, chat)
			c.workers.Unlock()
			return
		}
	}
}

// takeChatRead returns the event of a chat's read command to hand over, or false, and then the chat has no reader: its
// login is not connected, the outbox closed or the chat has no read command.
func (c *Connector) takeChatRead(ctx context.Context, chat int64, login networkid.UserLoginID) (string, bool) {
	c.workers.Lock()
	defer c.workers.Unlock()
	var stored string
	err := errReadNotConnected
	if !c.workers.closed && c.holds.isConnected(login) {
		err = c.store.Read(ctx, func(q *coredb.Queries) (err error) {
			stored, err = q.FindChatRead(ctx, coredb.FindChatReadParams{ChatID: chat,
				Read: corev1.CommandKind_COMMAND_KIND_READ})
			return err
		})
	}
	if err != nil {
		delete(c.workers.readers, chat)
		return "", false
	}
	return stored, true
}

func (c *Connector) handOverRead(ctx context.Context, chat int64, stored string) error {
	var read readEvent
	if err := json.Unmarshal([]byte(stored), &read); err != nil {
		return fmt.Errorf("read: %w", err)
	}
	receipt := event.ReceiptEventContent{}
	receipt.Set(formatPartEventID(chat, networkid.MessageID(read.Message), networkid.PartID(read.Part)),
		event.ReceiptTypeRead, UserID, event.ReadReceipt{Timestamp: time.UnixMilli(read.At)})
	return c.queueOutbox(ctx, "read", &event.Event{Type: event.EphemeralEventReceipt, RoomID: formatChatRoomID(chat),
		Content: event.Content{Parsed: &receipt}, Mautrix: event.MautrixInfo{EventSource: event.SourceEphemeral}})
}
