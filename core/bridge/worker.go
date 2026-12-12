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
	attempts    map[id.EventID]*sendAttempt
	connections map[networkid.UserLoginID]uint64
}

func newOutboxWorkers() outboxWorkers {
	return outboxWorkers{chats: make(map[int64]*chatWorker), attempts: make(map[id.EventID]*sendAttempt),
		connections: make(map[networkid.UserLoginID]uint64)}
}

type chatWorker struct {
	chat  int64
	login networkid.UserLoginID
	// A pending row from an earlier worker can already have reached the network.
	firstPending sql.NullInt64
	attempt      *sendAttempt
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

func (c *Connector) startChatWorker(chat int64, login networkid.UserLoginID) *chatWorker {
	if worker := c.workers.chats[chat]; worker != nil {
		return worker
	}
	worker := &chatWorker{chat: chat, login: login}
	c.workers.chats[chat] = worker
	c.workers.running.Go(func() { c.sendChat(c.bridge.BackgroundCtx, worker) })
	return worker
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
	var chats []int64
	err := c.store.Read(ctx, func(q *coredb.Queries) (err error) {
		chats, err = q.ListWaitingChats(ctx, coredb.ListWaitingChatsParams{Network: c.readNetworkID(),
			LoginID: string(login), Waiting: waiting})
		return err
	})
	for _, chat := range chats {
		c.startChatWorker(chat, login)
	}
	return err
}

func (c *Connector) sendChat(ctx context.Context, worker *chatWorker) {
	for after := int64(0); ; {
		send, attempt := c.takeChatSend(ctx, worker, after)
		if attempt == nil {
			return
		}
		after = send.Rowid
		result := c.sendClaim(ctx, worker.chat, send, attempt)
		c.workers.Lock()
		delete(c.workers.attempts, id.EventID(send.CommandID.String))
		worker.attempt = nil
		if c.workers.chats[worker.chat] != worker {
			c.workers.Unlock()
			return
		}
		if result == workerSendWaiting {
			c.parkChatSends(ctx, worker, after)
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

func (c *Connector) takeChatSend(ctx context.Context, worker *chatWorker, after int64) (
	coredb.FindNextChatSendRow, *sendAttempt,
) {
	c.workers.Lock()
	defer c.workers.Unlock()
	var send coredb.FindNextChatSendRow
	if c.workers.chats[worker.chat] != worker {
		return send, nil
	}
	if c.workers.closed || c.holds.isHeld(worker.login) {
		c.parkChatSends(ctx, worker, after)
		return send, nil
	}
	pending, waiting := store.ReadOutboxStatuses()
	err := c.store.Write(ctx, func(q *coredb.Queries) (err error) {
		send, err = q.FindNextChatSend(ctx, coredb.FindNextChatSendParams{ChatID: worker.chat,
			AfterRow: after, FirstPending: worker.firstPending, Pending: pending, Waiting: waiting})
		if err != nil {
			return err
		}
		if send.Status == waiting {
			return q.ResumeSend(ctx, coredb.ResumeSendParams{Rowid: send.Rowid, Pending: pending, Waiting: waiting})
		}
		return nil
	})
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			c.log.ErrorContext(ctx, "a claimed send could not be picked up", logging.Attr.LogErrClass(err))
			c.parkChatSends(ctx, worker, after)
		} else {
			delete(c.workers.chats, worker.chat)
		}
		return send, nil
	}
	attempt := &sendAttempt{result: make(chan workerSendResult, 1), connected: c.workers.connections[worker.login]}
	worker.attempt = attempt
	if send.CommandID.Valid {
		c.workers.attempts[id.EventID(send.CommandID.String)] = attempt
	}
	return send, attempt
}

func (c *Connector) parkChatSends(ctx context.Context, worker *chatWorker, after int64) {
	delete(c.workers.chats, worker.chat)
	if !worker.firstPending.Valid {
		return
	}
	ctx = context.WithoutCancel(ctx)
	pending, waiting := store.ReadOutboxStatuses()
	err := c.write(ctx, "park sends", func(q *coredb.Queries) error {
		return q.WaitQueuedChatSends(ctx, coredb.WaitQueuedChatSendsParams{ChatID: worker.chat,
			AfterRow: after, FirstPending: worker.firstPending, Pending: pending, Waiting: waiting})
	})
	if err != nil {
		c.log.ErrorContext(ctx, "queued sends could not be parked", logging.Attr.LogErrClass(err))
	}
}

func (c *Connector) sendClaim(ctx context.Context, chat int64, send coredb.FindNextChatSendRow,
	attempt *sendAttempt,
) workerSendResult {
	if !send.CommandID.Valid {
		return c.failClaim(ctx, chat, send.Rowid, errUnnamedOutboxSend)
	}
	evt, err := buildOutboxMessageEvent(chat, id.EventID(send.CommandID.String),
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
	err := c.commitThenDeleteStaged(ctx, c.write, "settle send", func(q *coredb.Queries) ([]string, error) {
		staged, err := readStagedName(ctx, q, rowid)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		if err := store.SettleInterruptedOutboxSend(ctx, q, rowid); err != nil || staged == "" {
			return nil, err
		}
		// A refusal can commit a waiting status before the worker hears about it.
		held, err := q.SendHoldsFile(ctx, string(formatFileURI(staged)))
		if err != nil || held {
			return nil, err
		}
		return []string{staged}, nil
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
