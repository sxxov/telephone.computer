package sync

import (
	"context"
	"time"
)

// commitPass is the least time from one pass to the next that a commit to core.sqlite starts, so a busy chat's new
// messages are planned together rather than a pass a message.
const commitPass = 10 * time.Second

// Run runs passes while the app is in the foreground, and returns once ctx ends. It passes at once, then again when
// the next window is due, when Kick is called, or after a commit to core.sqlite, at most once every commitPass: a
// commit sooner than that waits out the rest. state reads the chats assigned (Refresh, in the core) before the first
// pass, before any pass once the answer it read stops holding (at once for a max-age of 0, so before each pass), after
// a Kick, after a pass the server refused a chat in as in no active Space, and after a read that failed, which leaves
// the chats it returned with its error. A pass that fails runs again after backoffMin, or sooner on a Kick or a commit;
// what failed stays on its windows.
func (s *Sync) Run(ctx context.Context, state func(context.Context) (Assigned, error)) {
	var assigned Assigned // holds for no time, so the first pass reads the state
	for {
		// Taken before the pass, so a message written while it runs starts the next.
		commit, began := s.store.NextCommit(), time.Now()
		if s.stale.Swap(false) || !began.Before(assigned.until) {
			var err error
			if assigned, err = state(ctx); err != nil {
				assigned.until = time.Time{} // read again before the next pass
			}
		}
		next, err := s.Pass(ctx, assigned, true)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			next = time.Now().Add(backoffMin)
		}
		s.wait(ctx, commit, began.Add(commitPass), next)
	}
}

// Kick starts Run's next pass at once, as when the device is back online, after Run reads the server's state again,
// and makes the next pass, Run's or any other, upload at once each window a failed upload holds back: the failure was
// most likely the network's. A window the server named a time for keeps it. Kick never waits.
func (s *Sync) Kick() {
	s.retry.Store(true)
	s.stale.Store(true)
	select {
	case s.kick <- struct{}{}:
	default:
	}
}

// wait returns when ctx ends, at next (zero for never), on a Kick, or once commit is closed and the time is past
// notBefore.
func (s *Sync) wait(ctx context.Context, commit <-chan struct{}, notBefore, next time.Time) {
	var due <-chan time.Time
	if !next.IsZero() {
		timer := time.NewTimer(time.Until(next))
		defer timer.Stop()
		due = timer.C
	}
	select {
	case <-ctx.Done():
		return
	case <-due:
		return
	case <-s.kick:
		return
	case <-commit:
	}
	paced := time.NewTimer(time.Until(notBefore))
	defer paced.Stop()
	select {
	case <-ctx.Done():
	case <-due:
	case <-s.kick:
	case <-paced.C:
	}
}
