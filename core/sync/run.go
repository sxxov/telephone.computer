package sync

import (
	"context"
	"time"
)

// commitPass is the least time from one pass to the next that a commit to core.sqlite starts, so a busy chat's new
// messages are planned together rather than a pass a message.
const commitPass = 10 * time.Second

// Run runs passes while the app is in the foreground, until ctx ends, and returns its cause. It passes at once, then
// again when the next window is due, when Kick is called, or after a commit to core.sqlite, at most once every
// commitPass: a commit sooner than that waits out the rest. chats names, at each pass, the chats the server takes
// windows of. A pass that fails runs again after backoffMin, or sooner on a Kick or a commit.
func (s *Sync) Run(ctx context.Context, chats func() []string) error {
	for {
		// Taken before the pass, so a message written while it runs starts the next.
		commit, began := s.store.NextCommit(), time.Now()
		next, err := s.Pass(ctx, chats(), true)
		if ctx.Err() != nil {
			return context.Cause(ctx)
		}
		if err != nil {
			next = time.Now().Add(backoffMin)
		}
		s.wait(ctx, commit, began.Add(commitPass), next)
	}
}

// Kick starts Run's next pass at once, as when the device is back online. It never waits.
func (s *Sync) Kick() {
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
