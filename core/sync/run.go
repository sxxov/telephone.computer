package sync

import (
	"context"
	"errors"
	"time"
)

// commitPassGap is the least time from one pass to the next that a commit to core.sqlite starts, so a busy chat's new
// messages are planned together rather than a pass a message.
const commitPassGap = 10 * time.Second

// Run runs passes while the app is in the foreground, and returns once ctx ends. It passes at once, then again when the
// next window is due, when KickRun is called, or after a commit to core.sqlite, at most once every commitPassGap: a
// commit sooner than that waits out the rest. It reads the chats assigned (RefreshState) before the first pass, before
// any pass once the answer it read stops holding (at once for a max-age of 0, so before each pass), after a KickRun,
// and after a pass the server refused a chat in as in no active Space. A read that fails assigns nothing, so no pass
// runs on it: Run reads again after uploadBackoffMin, or sooner on a KickRun or a commit, and, signed out, on a KickRun
// or a commit alone. A pass that fails runs again after uploadBackoffMin, or sooner on a KickRun or a commit; what
// failed stays on its windows. A call our server refused as signed out (refuseSession) has Run end that session first,
// outside any pass's turn, unless a newer one has started since, and then read the state, signed out; an end that
// fails is tried again after uploadBackoffMin. A token an earlier install left (QueueLeftoverSignOut) Run signs out
// first, once, whatever the answer; a send that Run's end cuts off the next Run sends again.
func (s *Sync) Run(ctx context.Context) {
	var assigned AssignedState // holds for no time, so the first pass reads the state
	for {
		// Taken before the pass, so a message written while it runs starts the next.
		commit, began := s.store.WaitNextCommit(), time.Now()
		var err, read error
		if leftover := s.leftover.Swap(nil); leftover != nil {
			// Its answer changes nothing on the device: the token is gone, and a refusal is the old session's. Only a
			// send Run's end cut off had none, so the next Run sends it again.
			if _, err := s.client.SignOutToken(ctx, *leftover); err != nil && ctx.Err() != nil {
				s.leftover.CompareAndSwap(nil, leftover)
			}
		}
		if s.refused.Load() != 0 {
			err = s.endRefusedSession(ctx)
		}
		if err == nil && (s.stale.Swap(false) || !began.Before(assigned.until)) {
			assigned, read = s.RefreshState(ctx) // a failed read holds for no time, so the next pass reads again
		}
		var next time.Time
		switch {
		case err != nil:
		case read == nil:
			next, err = s.Pass(ctx, assigned, true)
		case !errors.Is(read, ErrSignedOut):
			err = read
		}
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			next = time.Now().Add(uploadBackoffMin)
		}
		s.waitNextPass(ctx, commit, began.Add(commitPassGap), next)
	}
}

// KickRun starts Run's next pass at once, as when the device is back online, after Run reads the server's state again,
// and makes the next pass, Run's or any other, upload at once each window a failed upload holds back: the failure was
// most likely the network's. A window the server named a time for keeps it, and so does one a server that serves no
// uploads holds back (uploadWindow). KickRun never waits.
func (s *Sync) KickRun() {
	s.retry.Store(true)
	s.stale.Store(true)
	select {
	case s.kick <- struct{}{}:
	default:
	}
}

// waitNextPass returns when ctx ends, at next (zero for never), on a KickRun, or once commit is closed and the time is
// past notBefore.
func (s *Sync) waitNextPass(ctx context.Context, commit <-chan struct{}, notBefore, next time.Time) {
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
