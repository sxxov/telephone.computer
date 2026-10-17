package sync

import (
	"context"
	"errors"
	"net/http"
	stdsync "sync"
	"time"
)

// Upload locks (P1-08, C53): one device streams a chat at a time. The
// service holds a chat's lock while it works on the chat's items, renews it
// at a third of the time left, and records the generation in sync_chat, so
// a restarted service renews the lock it held instead of waiting for it to
// expire.

type lockOutcome int

const (
	lockHeld lockOutcome = iota
	// lockBusy: another device holds the lock until Due.
	lockBusy
	// lockNotEntitled: no paid group funds the chat (C46).
	lockNotEntitled
	// lockUnknownChat: the API does not know the chat yet (P1-18).
	lockUnknownChat
)

type lockResult struct {
	Outcome lockOutcome
	// Ctx ends when a held lock is lost or released.
	Ctx context.Context
	Due time.Time
}

// errBlocked is an answer the checklist acts on (setup_loop.go): the session
// ended, the phone is not registered as a device, or the app is too old for
// the API. It stops the lanes from asking in vain, and nothing more: the
// reconciler runs the fact it names, and the lanes ask again once it is done.
type errBlocked struct{ kind string }

func (e errBlocked) Error() string { return "sync blocked: " + e.kind }

func blocking(kind string) error {
	switch kind {
	case "unauthenticated", "device_registration_required", "upgrade_required":
		return errBlocked{kind}
	}
	return nil
}

type heldLock struct {
	generation int64
	ctx        context.Context
	cancel     context.CancelFunc
	done       chan struct{}
	// releasing: a release of this lock is in flight.
	releasing bool
}

type locks struct {
	mu   stdsync.Mutex
	held map[string]*heldLock
	// gates serialize the asking for one chat's lock: two lanes working the
	// same chat at once must not both ask, or the second is told that the
	// first, the same device, holds it and its item waits out the lease.
	gates map[string]*stdsync.Mutex
	// releases counts the releases in flight, which Stop waits for.
	releases stdsync.WaitGroup
	api      *apiClient
	chats    chats
	clock    Clock
	log      Logger
	// changed tells the status a lock was won or lost.
	changed func()
	// base ends every renewal when the service stops.
	base context.Context
}

// remaining is how long a lock answered at expiresAt lasts, by the server's clock.
func (l *locks) remaining(result answer, expiresAt int64) time.Duration {
	now := l.clock.Now()
	if !result.ServerTime.IsZero() {
		now = result.ServerTime
	}
	return time.UnixMilli(expiresAt).Sub(now)
}

// gate is the mutex that serializes the asking for the chat's lock.
func (l *locks) gate(key string) *stdsync.Mutex {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.gates == nil {
		l.gates = map[string]*stdsync.Mutex{}
	}
	if l.gates[key] == nil {
		l.gates[key] = &stdsync.Mutex{}
	}
	return l.gates[key]
}

// ensure holds the chat's lock: the one held already, a recorded one that
// still renews, or a new one. The lanes working a chat share its lock, and
// the one that asks first holds the others back until the answer.
func (l *locks) ensure(ctx context.Context, state chatState) (lockResult, error) {
	gate := l.gate(state.Key)
	gate.Lock()
	defer gate.Unlock()
	l.mu.Lock()
	held := l.held[state.Key]
	l.mu.Unlock()
	if held != nil && held.ctx.Err() == nil {
		return lockResult{Outcome: lockHeld, Ctx: held.ctx}, nil
	}
	if state.LockGeneration > 0 {
		renewed, err := l.api.lock(ctx, http.MethodPut, state.Key, state.LockGeneration)
		if err != nil {
			return lockResult{}, err
		}
		if renewed.Kind == "ok" {
			return l.hold(state.Key, state.LockGeneration, l.remaining(renewed.answer, renewed.ExpiresAt), renewed.ExpiresAt)
		}
		if err := l.chats.setLock(ctx, state.Key, 0, 0); err != nil {
			return lockResult{}, err
		}
	}
	acquired, err := l.api.lock(ctx, http.MethodPost, state.Key, 0)
	if err != nil {
		return lockResult{}, err
	}
	switch acquired.Kind {
	case "granted":
		return l.hold(state.Key, acquired.Generation, l.remaining(acquired.answer, acquired.ExpiresAt), acquired.ExpiresAt)
	case "chat_upload_locked":
		left := max(l.remaining(acquired.answer, acquired.ExpiresAt), retryBase)
		return lockResult{Outcome: lockBusy, Due: l.clock.Now().Add(left)}, nil
	case "not_entitled":
		return lockResult{Outcome: lockNotEntitled}, nil
	case "unknown_chat":
		return lockResult{Outcome: lockUnknownChat}, nil
	}
	if err := blocking(acquired.Kind); err != nil {
		return lockResult{}, err
	}
	return lockResult{}, errors.Join(errUnsupported, errors.New("upload lock answer "+acquired.Kind))
}

func (l *locks) hold(key string, generation int64, left time.Duration, expiresAt int64) (lockResult, error) {
	if err := l.chats.setLock(context.Background(), key, generation, expiresAt); err != nil {
		return lockResult{}, err
	}
	ctx, cancel := context.WithCancel(l.base)
	held := &heldLock{generation: generation, ctx: ctx, cancel: cancel, done: make(chan struct{})}
	l.mu.Lock()
	if previous := l.held[key]; previous != nil {
		previous.cancel()
	}
	l.held[key] = held
	l.mu.Unlock()
	go l.renew(key, held, left)
	l.log("sync.lock_held", Fields{"chatKey": key, "generation": generation})
	l.changed()
	return lockResult{Outcome: lockHeld, Ctx: ctx}, nil
}

// renew keeps a held lock until it is released or lost. A failed renewal
// retries until the lock's own expiry has passed.
func (l *locks) renew(key string, held *heldLock, left time.Duration) {
	defer close(held.done)
	deadline := l.clock.Now().Add(left)
	for {
		interval := max(left/3, retryBase)
		if wait(held.ctx, l.clock, interval) != nil {
			return
		}
		result, err := l.api.lock(held.ctx, http.MethodPut, key, held.generation)
		if held.ctx.Err() != nil {
			return
		}
		switch {
		case err == nil && result.Kind == "ok":
			left = l.remaining(result.answer, result.ExpiresAt)
			deadline = l.clock.Now().Add(left)
			_ = l.chats.setLock(held.ctx, key, held.generation, result.ExpiresAt)
		case err != nil && l.clock.Now().Before(deadline):
			left = deadline.Sub(l.clock.Now())
		default:
			kind := "expired"
			if err == nil {
				kind = result.Kind
			}
			l.log("sync.lock_lost", Fields{"chatKey": key, "kind": kind})
			l.drop(key, held)
			_ = l.chats.setLock(context.Background(), key, 0, 0)
			return
		}
	}
}

func (l *locks) drop(key string, held *heldLock) {
	l.mu.Lock()
	if l.held[key] == held {
		delete(l.held, key)
	}
	l.mu.Unlock()
	held.cancel()
	l.changed()
}

// release gives a held lock back, so another device may take the chat now.
// The renewal stops first; the DELETE runs under its own deadline, not the
// service's context, so a service stopping meanwhile does not cut it off;
// and the lock stays held here until the API answered or the deadline
// passed. A release that fails leaves the lock to expire on the server.
func (l *locks) release(key string) error {
	l.mu.Lock()
	held := l.held[key]
	if held == nil || held.releasing {
		l.mu.Unlock()
		return nil
	}
	held.releasing = true
	l.releases.Add(1)
	l.mu.Unlock()
	defer l.releases.Done()
	held.cancel()
	<-held.done
	ctx, cancel := context.WithTimeout(context.Background(), releaseTimeout)
	defer cancel()
	result, err := l.api.lock(ctx, http.MethodDelete, key, held.generation)
	l.drop(key, held)
	if err != nil {
		return err
	}
	l.log("sync.lock_released", Fields{"chatKey": key, "kind": result.Kind})
	return l.chats.setLock(ctx, key, 0, 0)
}

// wait returns once no release is in flight.
func (l *locks) wait() {
	l.releases.Wait()
}

// count is how many chats' locks the service holds.
func (l *locks) count() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.held)
}

// keys lists the chats whose locks the service holds.
func (l *locks) keys() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	keys := make([]string, 0, len(l.held))
	for key := range l.held {
		keys = append(keys, key)
	}
	return keys
}
