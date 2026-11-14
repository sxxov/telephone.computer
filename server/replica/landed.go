package replica

import (
	"context"
	"fmt"
	"maps"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/store"
	"telephone.computer/shared/logging"
)

// LandedWithin bounds Landed's wait: the pass it asks for and, should that one fail, the scheduled pass after it.
const LandedWithin = 2 * ControlEvery

// ErrNotLanded is why Landed refuses: no copy of control.db holding the write landed in the bucket within LandedWithin,
// which it names in seconds, a number, since a Connect error's text holds only constants of basic types. The change
// stands, and the retry waits as long again.
var ErrNotLanded = fmt.Errorf("the server's backup has not caught up with this change within %d seconds, and the "+
	"change stands: call again", int64(LandedWithin/time.Second))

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
		landed, passed := r.status.after(store.ControlName, after), r.passed
		r.mu.Unlock()
		if landed {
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

// Passes counts each set's passes begun since the boot, by set name.
type Passes map[logging.Name]int

// Begun counts each set's passes begun so far. A pass that begins later reads every file after every write committed
// before the call, so once Status.Holds says so, the bucket holds them: passes are counted, not timed, as Landed's are,
// so no clock reading inside a transaction decides it.
func (r *Replica) Begun() Passes {
	r.mu.Lock()
	defer r.mu.Unlock()
	return maps.Clone(r.begun)
}

// begin counts a pass of the set named name as begun, before it reads any file, and returns its number.
func (r *Replica) begin(name logging.Name) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.begun[name]++
	return r.begun[name]
}

// end wakes every Landed waiting, as a pass ends.
func (r *Replica) end() {
	r.mu.Lock()
	defer r.mu.Unlock()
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
