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
	attempts    map[id.EventID]*workerAttempt
	connections map[networkid.UserLoginID]uint64
}

func newOutboxWorkers() outboxWorkers {
	return outboxWorkers{chats: make(map[int64]*chatWorker), readers: make(map[int64]bool),
		typists:  make(map[int64]*userTyping),
		attempts: make(map[id.EventID]*workerAttempt), connections: make(map[networkid.UserLoginID]uint64)}
}

type chatWorker struct {
	chat    int64
	login   networkid.UserLoginID
	attempt *workerAttempt
}

type workerSendResult int

const (
	workerSendSettled workerSendResult = iota
	workerSendWaiting
	workerSendUnrecorded
	workerSendInterrupted
)

type workerAttempt struct {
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
		chats, err = q.ListWaitingCommandChats(ctx, coredb.ListWaitingCommandChatsParams{Network: c.readNetworkID(),
			LoginID: string(login), Read: corev1.CommandKind_COMMAND_KIND_READ, Waiting: waiting})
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

// workerCommand is a chat's command its worker hands over: a send, with what its row sends, or the user's reaction or
// their taking one back. A taking back that finds no reaction of the user's to take back has nothing to take back.
type workerCommand struct {
	id                string
	kind              corev1.CommandKind
	send              coredb.ReadClaimedSendRow
	reaction          storedReaction
	nothingToTakeBack bool
}

// sendChat hands a chat's commands over one at a time, in the order they were claimed, each once the one before it is
// answered: so a reaction's outcome is written after the one before it, and the last the user tapped stands.
func (c *Connector) sendChat(ctx context.Context, worker *chatWorker) {
	for {
		command, attempt := c.takeChatCommand(ctx, worker)
		if attempt == nil {
			return
		}
		var result workerSendResult
		if command.kind == corev1.CommandKind_COMMAND_KIND_SEND {
			result = c.sendClaim(ctx, worker.chat, command.id, command.send, attempt)
		} else {
			result = c.sendReaction(ctx, worker.chat, command, attempt)
		}
		c.workers.Lock()
		delete(c.workers.attempts, id.EventID(command.id))
		worker.attempt = nil
		if c.workers.chats[worker.chat] != worker {
			c.workers.Unlock()
			return
		}
		if result == workerSendWaiting {
			c.parkChatCommands(ctx, worker)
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

func (c *Connector) takeChatCommand(ctx context.Context, worker *chatWorker) (workerCommand, *workerAttempt) {
	c.workers.Lock()
	defer c.workers.Unlock()
	var command workerCommand
	if c.workers.chats[worker.chat] != worker {
		return command, nil
	}
	if c.workers.closed || c.holds.isHeld(worker.login) {
		c.parkChatCommands(ctx, worker)
		return command, nil
	}
	pending, waiting := store.ReadOutboxStatuses()
	err := c.store.Write(ctx, func(q *coredb.Queries) error {
		next, err := q.FindNextChatCommand(ctx, coredb.FindNextChatCommandParams{ChatID: worker.chat,
			Read: corev1.CommandKind_COMMAND_KIND_READ, Waiting: waiting, Pending: pending})
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		} else if err != nil {
			return err
		}
		command = workerCommand{id: next.CommandID, kind: next.Kind}
		if next.Kind == corev1.CommandKind_COMMAND_KIND_SEND {
			command.send, err = q.ReadClaimedSend(ctx, next.MessageRowid.Int64)
		} else {
			var found bool
			command.reaction, found, err = takeReaction(ctx, q, worker.chat, next)
			command.nothingToTakeBack = !found
		}
		if err != nil {
			return err
		}
		return q.BeginCommandHandOver(ctx, coredb.BeginCommandHandOverParams{CommandID: next.CommandID,
			Pending: pending, Waiting: waiting})
	})
	if err != nil {
		c.log.ErrorContext(ctx, "a claimed command could not be picked up", logging.Attr.LogErrClass(err))
		c.parkChatCommands(ctx, worker)
		return command, nil
	} else if command.id == "" {
		delete(c.workers.chats, worker.chat)
		return command, nil
	}
	attempt := &workerAttempt{result: make(chan workerSendResult, 1), connected: c.workers.connections[worker.login]}
	worker.attempt = attempt
	c.workers.attempts[id.EventID(command.id)] = attempt
	return command, attempt
}

func (c *Connector) parkChatCommands(ctx context.Context, worker *chatWorker) {
	delete(c.workers.chats, worker.chat)
	ctx = context.WithoutCancel(ctx)
	pending, waiting := store.ReadOutboxStatuses()
	err := c.write(ctx, "park commands", func(q *coredb.Queries) error {
		return q.WaitQueuedChatCommands(ctx, coredb.WaitQueuedChatCommandsParams{ChatID: worker.chat, Pending: pending,
			Waiting: waiting})
	})
	if err != nil {
		c.log.ErrorContext(ctx, "queued commands could not be parked", logging.Attr.LogErrClass(err))
	}
}

func (c *Connector) sendClaim(ctx context.Context, chat int64, command string, send coredb.ReadClaimedSendRow,
	attempt *workerAttempt,
) workerSendResult {
	evt, err := buildOutboxMessageEvent(chat, id.EventID(command),
		rowContent{text: send.Text, media: send.MediaJson}, OutboxPart{Message: send.ReplyTo, Part: send.ReplyToPart.String},
		time.UnixMilli(send.SortTs))
	if err != nil {
		return c.failClaim(ctx, chat, send.Rowid, err)
	}
	result, refused, cause := c.awaitWorkerHandOver(ctx, evt, attempt)
	if refused {
		return c.failClaim(ctx, chat, send.Rowid, cause)
	}
	return c.settleClaim(ctx, send.Rowid, result)
}

// awaitWorkerHandOver hands a command's event over and returns its outcome as its status reported it (SendMessageStatus,
// which writes it), however late bridgev2 answers: an answer that its handler outlived its wait
// (bridgev2.ErrHandlerBackgrounded) comes with Success, and the status follows when the handler ends. A hand-over cut
// off before a status returns workerSendInterrupted. One bridgev2 took no action on, or failed with no status, is
// refused, with bridgev2's error as the cause, if any.
func (c *Connector) awaitWorkerHandOver(ctx context.Context, evt *event.Event, attempt *workerAttempt) (
	result workerSendResult, refused bool, cause error,
) {
	select {
	case result := <-attempt.result:
		return result, false, nil
	default:
	}
	res := c.handOver(ctx, evt)
	select {
	case result := <-attempt.result:
		return result, false, nil
	default:
	}
	if ctx.Err() != nil {
		return workerSendInterrupted, false, nil
	}
	// A zero result may be a panic. bridgev2 sends its status from a separate goroutine.
	if res.Ignored && res.EventID == "" || !res.Success && res.Error != nil {
		return 0, true, res.Error
	}
	select {
	case result := <-attempt.result:
		return result, false, nil
	case <-ctx.Done():
		return workerSendInterrupted, false, nil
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
	completeWorkerAttempt(c.workers.attempts[command], result)
}

func (c *Connector) notifyChatWorkerOfInterruption(chat int64) {
	if worker := c.workers.chats[chat]; worker != nil {
		completeWorkerAttempt(worker.attempt, workerSendInterrupted)
	}
}

func (c *Connector) removeChatWorker(chat int64) {
	c.notifyChatWorkerOfInterruption(chat)
	delete(c.workers.chats, chat)
}

func completeWorkerAttempt(attempt *workerAttempt, result workerSendResult) {
	if attempt != nil {
		select {
		case attempt.result <- result:
		default:
		}
	}
}
