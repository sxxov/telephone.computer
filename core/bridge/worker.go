package bridge

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
)

// outboxWorkers serializes claims, wakes and worker retirement. It never holds its lock across a hand-over.
type outboxWorkers struct {
	sync.Mutex
	running     sync.WaitGroup
	closed      bool
	chats       map[int64]*chatWorker
	readers     map[int64]bool
	typists     map[int64]*userTyping
	attempts    map[id.EventID]*sendAttempt
	connections map[networkid.UserLoginID]uint64
}

func newOutboxWorkers() outboxWorkers {
	return outboxWorkers{chats: make(map[int64]*chatWorker), readers: make(map[int64]bool),
		typists:  make(map[int64]*userTyping),
		attempts: make(map[id.EventID]*sendAttempt), connections: make(map[networkid.UserLoginID]uint64)}
}

type chatWorker struct {
	chat    int64
	login   networkid.UserLoginID
	attempt *sendAttempt
}

type workerSendResult int

const (
	workerSendSettled workerSendResult = iota
	workerSendWaiting
	workerSendUnrecorded
	workerSendInterrupted
)

type sendAttempt struct {
	result    chan workerSendResult
	connected uint64
}

func (c *Connector) startChatWorker(chat int64, login networkid.UserLoginID) {
	if c.workers.chats[chat] != nil {
		return
	}
	worker := &chatWorker{chat: chat, login: login}
	c.workers.chats[chat] = worker
	c.workers.running.Go(func() { c.sendChat(c.bridge.BackgroundCtx, worker) })
}

// wakeConnectedWorkers hands login's waiting sends over if it is connected and not parked. It counts the let-go as a
// connection, so sendChat starts again a worker whose send was refused before this let-go. The caller holds the
// workers lock.
func (c *Connector) wakeConnectedWorkers(ctx context.Context, login networkid.UserLoginID) error {
	if !c.holds.isConnected(login) {
		return nil
	}
	c.workers.connections[login]++
	return c.wakeOutboxWorkers(ctx, login)
}

func (c *Connector) wakeOutboxWorkers(ctx context.Context, login networkid.UserLoginID) error {
	if c.workers.closed {
		return nil
	}
	_, waiting := store.ReadOutboxStatuses()
	var chats, reads []int64
	err := c.store.Read(ctx, func(q *coredb.Queries) (err error) {
		chats, err = q.ListWaitingSendChats(ctx, coredb.ListWaitingSendChatsParams{Network: c.readNetworkID(),
			LoginID: string(login), Send: corev1.CommandKind_COMMAND_KIND_SEND, Waiting: waiting})
		if err != nil {
			return err
		}
		reads, err = q.ListWaitingReadChats(ctx, coredb.ListWaitingReadChatsParams{Network: c.readNetworkID(),
			LoginID: string(login), Read: corev1.CommandKind_COMMAND_KIND_READ})
		return err
	})
	for _, chat := range chats {
		c.startChatWorker(chat, login)
	}
	for _, chat := range reads {
		c.startChatReadSender(chat, login)
	}
	return err
}

func (c *Connector) sendChat(ctx context.Context, worker *chatWorker) {
	for {
		send, attempt := c.takeChatSend(ctx, worker)
		if attempt == nil {
			return
		}
		result := c.sendClaim(ctx, worker.chat, send, attempt)
		c.workers.Lock()
		delete(c.workers.attempts, id.EventID(send.CommandID))
		worker.attempt = nil
		if c.workers.chats[worker.chat] != worker {
			c.workers.Unlock()
			return
		}
		if result == workerSendWaiting {
			c.parkChatSends(ctx, worker)
			// A connection may have reported success before the refusal's waiting status committed.
			if !c.workers.closed && c.holds.isLetGo(worker.login) &&
				c.workers.connections[worker.login] != attempt.connected {
				c.startChatWorker(worker.chat, worker.login)
			}
			c.workers.Unlock()
			return
		}
		c.workers.Unlock()
	}
}

func (c *Connector) takeChatSend(ctx context.Context, worker *chatWorker) (
	coredb.FindNextChatSendRow, *sendAttempt,
) {
	c.workers.Lock()
	defer c.workers.Unlock()
	var send coredb.FindNextChatSendRow
	if c.workers.chats[worker.chat] != worker {
		return send, nil
	}
	if c.workers.closed || c.holds.isHeld(worker.login) {
		c.parkChatSends(ctx, worker)
		return send, nil
	}
	pending, waiting := store.ReadOutboxStatuses()
	err := c.store.Write(ctx, func(q *coredb.Queries) (err error) {
		send, err = q.FindNextChatSend(ctx, coredb.FindNextChatSendParams{ChatID: worker.chat, Pending: pending,
			Waiting: waiting})
		if err != nil {
			return err
		}
		return q.BeginSendHandOver(ctx, coredb.BeginSendHandOverParams{Rowid: send.Rowid, Pending: pending,
			Waiting: waiting})
	})
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			c.log.ErrorContext(ctx, "a claimed send could not be picked up", logging.Attr.LogErrClass(err))
			c.parkChatSends(ctx, worker)
		} else {
			delete(c.workers.chats, worker.chat)
		}
		return send, nil
	}
	attempt := &sendAttempt{result: make(chan workerSendResult, 1), connected: c.workers.connections[worker.login]}
	worker.attempt = attempt
	c.workers.attempts[id.EventID(send.CommandID)] = attempt
	return send, attempt
}

func (c *Connector) parkChatSends(ctx context.Context, worker *chatWorker) {
	delete(c.workers.chats, worker.chat)
	ctx = context.WithoutCancel(ctx)
	pending, waiting := store.ReadOutboxStatuses()
	err := c.write(ctx, "park sends", func(q *coredb.Queries) error {
		return q.WaitQueuedChatSends(ctx, coredb.WaitQueuedChatSendsParams{ChatID: worker.chat, Pending: pending,
			Waiting: waiting})
	})
	if err != nil {
		c.log.ErrorContext(ctx, "queued sends could not be parked", logging.Attr.LogErrClass(err))
	}
}

func (c *Connector) sendClaim(ctx context.Context, chat int64, send coredb.FindNextChatSendRow,
	attempt *sendAttempt,
) workerSendResult {
	evt, err := buildOutboxMessageEvent(chat, id.EventID(send.CommandID),
		rowContent{text: send.Text, media: send.MediaJson}, OutboxPart{Message: send.ReplyTo, Part: send.ReplyToPart.String},
		time.UnixMilli(send.SortTs))
	if err != nil {
		return c.failClaim(ctx, chat, send.Rowid, err)
	}
	select {
	case result := <-attempt.result:
		return c.settleClaim(ctx, send.Rowid, result)
	default:
	}
	res := c.handOver(ctx, evt)
	select {
	case result := <-attempt.result:
		return c.settleClaim(ctx, send.Rowid, result)
	default:
	}
	if ctx.Err() != nil {
		return c.settleClaim(ctx, send.Rowid, workerSendInterrupted)
	}
	// A zero result may be a panic. bridgev2 sends its status from a separate goroutine.
	if res.Ignored && res.EventID == "" || !res.Success && res.Error != nil {
		return c.failClaim(ctx, chat, send.Rowid, res.Error)
	}
	select {
	case result := <-attempt.result:
		return c.settleClaim(ctx, send.Rowid, result)
	case <-ctx.Done():
		return c.settleClaim(ctx, send.Rowid, workerSendInterrupted)
	}
}

func (c *Connector) failClaim(ctx context.Context, chat, rowid int64, cause error) workerSendResult {
	if cause != nil {
		c.log.ErrorContext(ctx, "a claimed send did not reach the network", logging.Attr.LogErrClass(cause))
	}
	err := c.commitThenDeleteStaged(ctx, c.write, "fail send", func(q *coredb.Queries) ([]string, error) {
		pending, waiting := store.ReadOutboxStatuses()
		if err := q.FailPart(ctx, coredb.FailPartParams{Rowid: rowid, ChatID: chat, Pending: pending,
			Waiting: waiting, Status: corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT,
			Failure: string(event.MessageStatusGenericError)}); err != nil {
			return nil, err
		}
		staged, err := releaseFromOutbox(ctx, q, rowid)
		return []string{staged}, err
	})
	if err != nil {
		c.log.ErrorContext(ctx, "a send's outcome was not recorded", logging.Attr.LogErrClass(err))
		return workerSendUnrecorded
	}
	return workerSendSettled
}

func (c *Connector) settleClaim(ctx context.Context, rowid int64, result workerSendResult) workerSendResult {
	if result != workerSendInterrupted {
		return result
	}
	ctx = context.WithoutCancel(ctx)
	// An interrupted send keeps its staged file for the user's Retry, as one a kill interrupted does.
	err := c.write(ctx, "settle send", func(q *coredb.Queries) error {
		return store.SettleInterruptedOutboxSend(ctx, q, rowid)
	})
	if err != nil {
		c.log.ErrorContext(ctx, "an interrupted send could not be settled", logging.Attr.LogErrClass(err))
		return workerSendUnrecorded
	}
	return workerSendSettled
}

func (c *Connector) finishWorkerSend(command id.EventID, result workerSendResult) {
	c.workers.Lock()
	defer c.workers.Unlock()
	completeSendAttempt(c.workers.attempts[command], result)
}

func (c *Connector) notifyChatWorkerOfInterruption(chat int64) {
	if worker := c.workers.chats[chat]; worker != nil {
		completeSendAttempt(worker.attempt, workerSendInterrupted)
	}
}

func (c *Connector) removeChatWorker(chat int64) {
	c.notifyChatWorkerOfInterruption(chat)
	delete(c.workers.chats, chat)
}

func completeSendAttempt(attempt *sendAttempt, result workerSendResult) {
	if attempt != nil {
		select {
		case attempt.result <- result:
		default:
		}
	}
}
