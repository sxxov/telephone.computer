package replica

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/store"
)

// LandedWithin bounds Landed's wait: the pass it asks for and, should that one fail, the scheduled pass after it.
const LandedWithin = 2 * ControlEvery

// ErrNotLanded is why Landed refuses: no copy of control.db holding the write landed in the bucket within LandedWithin.
var ErrNotLanded = errors.New("the server's backup has not caught up with this change, which stands: call again in a " +
	"minute")

// Landed returns once a copy of control.db holding every write committed before the call has landed in the bucket. A
// write that removes access answers only then, so that a restore, which goes back by up to a pass, never brings the
// access back (RFC §7.2). It asks the control.db pass of Run to start at once rather than at its next tick, and waits
// for a pass that began after the call and copied all it tried; passes are counted, not timed, so no clock reading
// decides it. When none has within LandedWithin, it returns a *connect.Error made for the call, Unavailable, wrapping
// ErrNotLanded: the write stands, and a retry, which changes nothing, waits again. It returns ctx's error should ctx
// end first.
func (r *Replica) Landed(ctx context.Context) error {
	r.mu.Lock()
	after := r.begun[store.ControlName]
	r.mu.Unlock()
	select {
	case r.nudge <- struct{}{}:
	default: // a pass is asked for already
	}
	wait, cancel := context.WithTimeoutCause(ctx, LandedWithin, ErrNotLanded)
	defer cancel()
	for {
		r.mu.Lock()
		landed, passed := r.landed[store.ControlName], r.passed
		r.mu.Unlock()
		if landed > after {
			return nil
		}
		select {
		case <-passed:
		case <-wait.Done():
			if err := ctx.Err(); err != nil {
				return err
			}
			return connect.NewError(connect.CodeUnavailable, ErrNotLanded)
		}
	}
}

// begin counts a pass of the set named name as begun, before it reads any file, and returns its number.
func (r *Replica) begin(name string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.begun[name]++
	return r.begun[name]
}

// end records that pass n of the set named name ended, as having copied all it tried when complete, and wakes every
// Landed waiting.
func (r *Replica) end(name string, n int, complete bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if complete {
		r.landed[name] = max(r.landed[name], n)
	}
	close(r.passed)
	r.passed = make(chan struct{})
}

// tick waits for the next pass of s: its ticker, or for control.db a Landed asking, until ctx ends, and reports
// whether to pass.
func (r *Replica) tick(ctx context.Context, s set, ticker *time.Ticker) bool {
	var asked <-chan struct{}
	if s.name == store.ControlName {
		asked = r.nudge
	}
	select {
	case <-ctx.Done():
		return false
	case <-ticker.C:
	case <-asked:
	}
	return true
}
