package bridge

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
)

// History is what a network tells this side of a chat's history beyond bridgev2's backfill task, which says only
// whether the chat's start is reached (RFC §5.3, §6.4). The zero History says nothing more.
type History struct {
	// Pending, unless nil, counts the messages of portal's chat sent before before that the network has handed over
	// and bridgev2 has not backfilled yet, and says whether the network may hold older ones still; before is the zero
	// time when the chat holds no message. Nil, the network hands over nothing before bridgev2 backfills it.
	Pending func(ctx context.Context, login *bridgev2.UserLogin, portal *bridgev2.Portal, before time.Time) (
		messages int, more bool, err error)
	// Step bounds how long a full sync waits on one backfill of a chat: past it, the network's answer is taken as lost
	// and the chat is asked again. A network that holds back another request while one may still be answered sets it
	// past that wait and the backfill queue's longest pass; zero is DefaultHistoryStep.
	Step time.Duration
}

// DefaultHistoryStep is a full sync's step for a network that sets none.
const DefaultHistoryStep = time.Hour

// history is this side's record of the chats' history: the chats whose rows a batch of history has changed, and the
// full syncs under way, which RunHistory drives.
type history struct {
	network History
	// wake has a token while dirty holds chats to refresh.
	wake chan struct{}

	mu    sync.Mutex
	dirty map[int64]bool
	// ctx is RunHistory's while it runs, and nil otherwise: no full sync starts without it.
	ctx context.Context
	// syncing is the chats whose full sync runs, each driven once.
	syncing map[int64]bool
	running sync.WaitGroup
	// refreshing holds refreshHistoryRow from its read to its write, so the last to start, which read the newest state,
	// writes last: a refresh after a batch and a full sync's after the batch's backfill ended may otherwise cross.
	refreshing sync.Mutex
}

func newHistory() history {
	return history{wake: make(chan struct{}, 1), dirty: map[int64]bool{}, syncing: map[int64]bool{}}
}

// SetHistory sets what the bridge's network tells of its chats' history, and returns c.
func (c *Connector) SetHistory(h History) *Connector {
	c.history.network = h
	return c
}

// markForRefresh marks chat's history row for RunHistory to refresh: a batch of its history has been written, or its
// conversation opened.
func (h *history) markForRefresh(chat int64) {
	h.mu.Lock()
	h.dirty[chat] = true
	h.mu.Unlock()
	select {
	case h.wake <- struct{}{}:
	default:
	}
}

// RunHistory keeps each chat's history row as its network says (refreshHistoryRow), after each batch of its history
// this side writes, and drives each chat in full sync to its start, until ctx ends; then it waits for those full syncs
// to end. The core runs it beside bridgev2's backfill queue, which the full syncs go through, and resumes there every
// full sync that had not reached its chat's start.
func (c *Connector) RunHistory(ctx context.Context) {
	h := &c.history
	h.mu.Lock()
	h.ctx = ctx
	h.mu.Unlock()
	defer h.running.Wait()
	defer func() {
		h.mu.Lock()
		h.ctx = nil
		h.mu.Unlock()
	}()
	var chats []int64
	if err := c.store.Read(ctx, func(q *coredb.Queries) (err error) {
		chats, err = q.ListFullSyncs(ctx, corev1.HistorySync_HISTORY_SYNC_FULL)
		return err
	}); err != nil {
		c.log.ErrorContext(ctx, "the full syncs were not resumed", logging.Attr.LogErrClass(err))
	}
	for _, chat := range chats {
		c.startFullSync(chat)
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-h.wake:
		}
		h.mu.Lock()
		dirty := h.dirty
		h.dirty = map[int64]bool{}
		h.mu.Unlock()
		for chat := range dirty {
			if _, err := c.refreshHistoryRow(ctx, chat); err != nil {
				c.log.ErrorContext(ctx, "a chat's history was not refreshed", logging.Attr.LogErrClass(err))
			}
		}
	}
}

// RefreshHistory has RunHistory refresh the history row of the chat keyed key, as its conversation opens: a chat
// whose network has sent no batch of it since the core started, or whose last backfill bridged nothing, may hold
// numbers older than its network's. A key that names no chat is nothing to refresh.
func (c *Connector) RefreshHistory(ctx context.Context, key string) {
	var row coredb.Chat
	err := c.store.Read(ctx, func(q *coredb.Queries) (err error) {
		row, err = q.LoadChat(ctx, key)
		return err
	})
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		c.log.ErrorContext(ctx, "a chat's history was not refreshed", logging.Attr.LogErrClass(err))
	default:
		c.history.markForRefresh(row.ID)
	}
}

// SetHistorySync switches the chat keyed key to mode, full sync or the default; a switch to full sync starts it.
func (c *Connector) SetHistorySync(ctx context.Context, key string, mode corev1.HistorySync) error {
	var chat int64
	if err := c.write(ctx, "set history sync", func(q *coredb.Queries) error {
		row, err := q.LoadChat(ctx, key)
		if err != nil {
			return err
		}
		chat = row.ID
		return q.SetHistorySync(ctx, coredb.SetHistorySyncParams{ChatID: chat, Sync: mode})
	}); err != nil {
		return err
	}
	if mode == corev1.HistorySync_HISTORY_SYNC_FULL {
		c.startFullSync(chat)
	}
	return nil
}

// startFullSync starts chat's full sync, unless it runs already or RunHistory does not.
func (c *Connector) startFullSync(chat int64) {
	h := &c.history
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.ctx == nil || h.ctx.Err() != nil || h.syncing[chat] {
		return
	}
	h.syncing[chat] = true
	h.running.Add(1)
	go func(ctx context.Context) {
		defer h.running.Done()
		defer func() {
			h.mu.Lock()
			delete(h.syncing, chat)
			h.mu.Unlock()
		}()
		c.runFullSync(ctx, chat)
	}(h.ctx)
}

// runFullSync runs chat's full sync: while the chat is in full sync and short of its start, one backfill of it at a
// time through bridgev2's backfill queue, as ManualBackfill asks the network for the history before the chat's oldest.
// Each waits for bridgev2 to report it done, the network's answer bridged, or for the network's step, past which the
// answer is taken as lost; after a backfill that fails, as each does while the login is offline, it waits out the
// queue's error backoff, doubled for each failure in a row up to the step, before the next. It ends with ctx, at the
// chat's start, and once the chat is back on the default sync.
func (c *Connector) runFullSync(ctx context.Context, chat int64) {
	step := c.history.network.Step
	if step == 0 {
		step = DefaultHistoryStep
	}
	for failures := 0; ; failures++ {
		state, err := c.refreshHistoryRow(ctx, chat)
		switch {
		case err != nil:
			c.log.ErrorContext(ctx, "a full sync could not read its chat", logging.Attr.LogErrClass(err))
		case !state.full || state.started:
			return
		case state.portal == nil: // bridgev2 has not made the chat's room yet
		default:
			err = c.backfillOnce(ctx, state, step)
			if err == nil {
				failures = -1
				continue
			}
			if ctx.Err() != nil {
				return
			}
			c.log.ErrorContext(ctx, "a full sync's backfill failed", logging.Attr.LogErrClass(err))
		}
		timer := time.NewTimer(deriveBackoff(failures, step))
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

// deriveBackoff returns how long a full sync waits after failures failures in a row, the first being 0: bridgev2's
// backfill queue error backoff, doubled for each failure before it, up to step.
func deriveBackoff(failures int, step time.Duration) time.Duration {
	wait := bridgev2.BackfillQueueErrorBackoff
	for range failures {
		if wait >= step {
			break
		}
		wait *= 2
	}
	return min(wait, step)
}

// backfillOnce has bridgev2's backfill queue backfill the chat once, and waits for it to report the backfill done, with
// its error, or for step to pass, which is no error: the network's answer is taken as lost, to be asked for again.
func (c *Connector) backfillOnce(ctx context.Context, state chatHistory, step time.Duration) error {
	done := make(chan error, 1)
	c.bridge.WakeupBackfillQueue(&bridgev2.ManualBackfill{Source: state.login, Portal: state.portal,
		DoneCallback: func(err error) {
			select {
			case done <- err:
			default:
			}
		}})
	timer := time.NewTimer(step)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	case err := <-done:
		return err
	}
}

// chatHistory is what refreshHistoryRow found of a chat: whether it is in full sync, whether bridgev2 has backfilled it
// to its start, and the portal and login a backfill of it takes.
type chatHistory struct {
	full, started bool
	portal        *bridgev2.Portal
	login         *bridgev2.UserLogin
}

// refreshHistoryRow writes chat's history row as its network says now: the messages it has handed over, older than the
// chat's oldest, that the chat does not hold, and whether the total is exact, which it is once bridgev2's backfill task
// has reached the chat's start or the network says it holds no more. A chat with no portal or login, as before bridgev2
// has made its room, is left as it is.
func (c *Connector) refreshHistoryRow(ctx context.Context, chat int64) (chatHistory, error) {
	c.history.refreshing.Lock()
	defer c.history.refreshing.Unlock()
	var row coredb.ReadHistoryRow
	if err := c.store.Read(ctx, func(q *coredb.Queries) (err error) {
		row, err = q.ReadHistory(ctx, chat)
		return err
	}); err != nil {
		return chatHistory{}, fmt.Errorf("history of a chat: %w", err)
	}
	state := chatHistory{login: c.bridge.GetCachedUserLoginByID(networkid.UserLoginID(row.LoginID))}
	state.full = row.Sync == corev1.HistorySync_HISTORY_SYNC_FULL
	portal, err := c.bridge.GetPortalByMXID(ctx, formatChatRoomID(chat))
	if err != nil || portal == nil || state.login == nil {
		return state, err
	}
	state.portal = portal
	task, err := c.bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
	if err != nil {
		return state, err
	}
	state.started = task != nil && task.IsDone
	pending, more := 0, !state.started
	if c.history.network.Pending != nil {
		var before time.Time
		if row.Oldest > 0 {
			before = time.UnixMilli(row.Oldest)
		}
		var holds bool
		if pending, holds, err = c.history.network.Pending(ctx, state.login, portal, before); err != nil {
			return state, err
		}
		more = more && holds
	}
	return state, c.write(ctx, "history progress", func(q *coredb.Queries) error {
		return q.SetHistoryProgress(ctx, coredb.SetHistoryProgressParams{ChatID: chat, Pending: int64(pending),
			Complete: !more})
	})
}
