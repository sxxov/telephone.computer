package mobile

import (
	"context"
	"errors"
	"sync"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// The send gate (C130, research 2026-10-17T00-49-32 R3): sends leave the
// phone one at a time, in the order they reached the runtime, and a send to a
// different chat waits until sendSpacing has passed since the last one ended.
// That is a human's pace; it is a floor, never a schedule, so nothing sends on
// its own and a person's tap is never dropped: it queues, or, past
// sendQueueWait, is answered "unavailable" with nothing saved, and the app
// delivers it again from the draft it still holds.

const (
	sendSpacing   = nativeSendSpacingMs * time.Millisecond
	sendQueueWait = nativeSendQueueWaitMs * time.Millisecond
)

type sendGate struct {
	clock   devicesync.Clock
	spacing time.Duration

	mu sync.Mutex
	// held is true while a send, or a turn about to start, owns the gate.
	held  bool
	queue []*gateTurn
	// last is the chat of the last send that reached the source, and lastEnd
	// when it ended.
	last    chatRef
	hasLast bool
	lastEnd time.Time
}

// gateTurn is one waiting send. granted closes when the gate passes to it.
type gateTurn struct {
	granted chan struct{}
}

func newSendGate(clock devicesync.Clock, spacing time.Duration) *sendGate {
	return &sendGate{clock: clock, spacing: spacing}
}

// enter waits for the send's turn, then for its spacing, and returns the
// function that gives the gate back; sent says whether the send reached the
// source, which is what starts the next spacing. It fails with the context's
// error and holds nothing when ctx ends first.
func (gate *sendGate) enter(ctx context.Context, chat chatRef) (func(sent bool), error) {
	turn := &gateTurn{granted: make(chan struct{})}
	gate.mu.Lock()
	if gate.held {
		gate.queue = append(gate.queue, turn)
	} else {
		gate.held = true
		close(turn.granted)
	}
	gate.mu.Unlock()
	select {
	case <-turn.granted:
	case <-ctx.Done():
		gate.abandon(turn)
		return nil, ctx.Err()
	}
	if wait := gate.spacingWait(chat); wait > 0 {
		select {
		case <-gate.clock.After(wait):
		case <-ctx.Done():
			gate.pass()
			return nil, ctx.Err()
		}
	}
	return func(sent bool) { gate.leave(chat, sent) }, nil
}

// spacingWait is how long the send must still wait for the spacing after the
// last send: nothing for the same chat, or when none reached the source.
func (gate *sendGate) spacingWait(chat chatRef) time.Duration {
	gate.mu.Lock()
	defer gate.mu.Unlock()
	if !gate.hasLast || gate.last == chat {
		return 0
	}
	return gate.lastEnd.Add(gate.spacing).Sub(gate.clock.Now())
}

// abandon takes a turn whose wait ended out of the queue, or, when the gate
// reached it in the meantime, gives the gate on.
func (gate *sendGate) abandon(turn *gateTurn) {
	gate.mu.Lock()
	for index, queued := range gate.queue {
		if queued == turn {
			gate.queue = append(gate.queue[:index], gate.queue[index+1:]...)
			gate.mu.Unlock()
			return
		}
	}
	gate.mu.Unlock()
	gate.pass()
}

// leave records the send that ended and hands the gate to the next turn.
func (gate *sendGate) leave(chat chatRef, sent bool) {
	if sent {
		now := gate.clock.Now()
		gate.mu.Lock()
		gate.last, gate.hasLast, gate.lastEnd = chat, true, now
		gate.mu.Unlock()
	}
	gate.pass()
}

// pass gives the gate to the oldest waiting turn, or frees it.
func (gate *sendGate) pass() {
	gate.mu.Lock()
	defer gate.mu.Unlock()
	if len(gate.queue) == 0 {
		gate.held = false
		return
	}
	next := gate.queue[0]
	gate.queue = gate.queue[1:]
	close(next.granted)
}

// errClosedSend answers a send that reaches a closed runtime, as the send
// itself does for a handle it no longer knows.
var errClosedSend = errors.New("stale or foreign send handle")

// dispatchPaced runs one send under the platform policy: an account the
// policy holds back, or a send that does not get its turn in time, saves
// nothing and is answered unavailable; every other send goes in order, spaced
// from the last.
func (runtime *Runtime) dispatchPaced(connectionID, generation string, chat chatRef, command localmatrix.SendCommand, file *outgoingFile, replyTo *sourceRef) (localmatrix.SendView, error) {
	if runtime.policy.ctx.Err() != nil {
		return localmatrix.SendView{}, errClosedSend
	}
	if runtime.policy.held(chat.AccountID) {
		return localmatrix.SendView{}, errors.Join(errSendUnavailable, errAccountHeld)
	}
	// The wait is bounded on the gate's own clock, so tests move it.
	ctx, cancel := context.WithCancel(runtime.policy.ctx)
	expired := runtime.gate.clock.After(sendQueueWait)
	go func() {
		select {
		case <-expired:
			cancel()
		case <-ctx.Done():
		}
	}()
	leave, err := runtime.gate.enter(ctx, chat)
	cancel()
	if err != nil {
		if runtime.policy.ctx.Err() != nil {
			return localmatrix.SendView{}, errClosedSend
		}
		return localmatrix.SendView{}, errors.Join(errSendUnavailable, err)
	}
	// The state may have changed while the send waited.
	if runtime.policy.held(chat.AccountID) {
		leave(false)
		return localmatrix.SendView{}, errors.Join(errSendUnavailable, errAccountHeld)
	}
	view, err := runtime.dispatchSend(connectionID, generation, chat, command, file, replyTo)
	leave(!errors.Is(err, errSendUnavailable) && !errors.Is(err, errSendRefused))
	return view, err
}
