package replica

import (
	"context"
	"fmt"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/store"
)

// LandedWithin bounds AwaitLanded's wait: the pass it asks for and, should that one fail, the scheduled pass after it.
const LandedWithin = 2 * ControlEvery

// ErrNotLanded is why AwaitLanded refuses: no copy of control.db holding the write landed in the bucket within
// LandedWithin, which it names in seconds, a number, since a Connect error's text holds only constants of basic types.
// The change stands, and the retry waits as long again.
var ErrNotLanded = fmt.Errorf("the server's backup has not caught up with this change within %d seconds, and the "+
	"change stands: call again", int64(LandedWithin/time.Second))

// AwaitLanded returns once a copy of control.db holding every write committed before the call has landed in the bucket.
// A write that removes access answers only then, so that a restore, which goes back by up to a pass, never brings the
// access back (RFC §7.2). It asks the control.db pass of Run to start at once rather than at its next tick, and waits
// for a pass that began after the call and copied all it tried; passes are counted, not timed, so no clock reading
// decides it. When none has within LandedWithin, it returns a *connect.Error made for the call, Unavailable, wrapping
// ErrNotLanded: the write stands, and a retry, which changes nothing, waits again. It returns ctx's error should ctx
// end first.
func (r *Replica) AwaitLanded(ctx context.Context) error {
	r.mu.Lock()
	after := r.begun[store.ControlFile]
	r.mu.Unlock()
	select {
	case r.nudge <- struct{}{}:
	default: // a pass is asked for already
	}
	wait, cancel := context.WithTimeoutCause(ctx, LandedWithin, ErrNotLanded)
	defer cancel()
	for {
		r.mu.Lock()
		landed, passed := r.status.hasPassedSince(store.ControlFile, after), r.passed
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
