package sync

import (
	"context"
	"fmt"
	stdsync "sync"
	"time"
)

// Draining for background work (plan064 M4b): the app's background job runs
// the service until it has nothing more to do within the job's budget, then
// stops it. Nothing here runs on a period; the drain waits on the service's
// own activity and on the due times it already knows.

// activity wakes drains whenever the service's work may have changed: a
// chat was marked, a plan or an item finished, or the lanes were blocked.
type activity struct {
	mu      stdsync.Mutex
	changed chan struct{}
}

// wait returns a channel that closes at the next notify.
func (a *activity) wait() <-chan struct{} {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.changed == nil {
		a.changed = make(chan struct{})
	}
	return a.changed
}

func (a *activity) notify() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.changed != nil {
		close(a.changed)
	}
	a.changed = make(chan struct{})
}

// working counts a planning pass or an item in progress; done ends it.
func (s *Service) working() {
	s.mu.Lock()
	s.busy++
	s.mu.Unlock()
}

func (s *Service) done() {
	s.mu.Lock()
	s.busy--
	s.mu.Unlock()
	s.activity.notify()
}

// pendingBefore reports whether work is left that is due before deadline:
// a chat to plan, a plan or item in progress, or a queued item. It also
// returns the earliest such due time still ahead (zero when none is). A
// service whose lanes wait on an answer (setup_loop.go) has none: it takes no
// work until the checklist clears it.
func (s *Service) pendingBefore(ctx context.Context, deadline time.Time) (bool, time.Time, error) {
	var ahead time.Time
	later := func(at time.Time) {
		if at.After(s.clock.Now()) && (ahead.IsZero() || at.Before(ahead)) {
			ahead = at
		}
	}
	s.mu.Lock()
	halted, pending := s.status.state != "running" || s.blocked(), s.busy > 0
	for _, at := range s.dirty {
		if at.Before(deadline) {
			pending = true
			later(at)
		}
	}
	s.mu.Unlock()
	if halted {
		return false, time.Time{}, nil
	}
	var next *int64
	if err := s.queue.db.QueryRowContext(ctx,
		`SELECT min(next_attempt_at) FROM sync_queue WHERE state = 'queued'`).Scan(&next); err != nil {
		return false, time.Time{}, fmt.Errorf("read next sync item: %w", err)
	}
	if next != nil && time.UnixMilli(*next).Before(deadline) {
		pending = true
		later(time.UnixMilli(*next))
	}
	return pending, ahead, nil
}

// Pending reports whether the service has work due before deadline.
func (s *Service) Pending(ctx context.Context, deadline time.Time) (bool, error) {
	pending, _, err := s.pendingBefore(ctx, deadline)
	return pending, err
}

// Drain waits until the service has no work due before deadline, or until
// the deadline passes, ctx ends or the service stops. It reports whether the
// service went idle. Work due later (a parked chat, a long backoff) is left
// for the next start.
func (s *Service) Drain(ctx context.Context, deadline time.Time) (bool, error) {
	for {
		changed := s.activity.wait()
		pending, ahead, err := s.pendingBefore(ctx, deadline)
		if err != nil || !pending {
			return err == nil, err
		}
		now := s.clock.Now()
		if !now.Before(deadline) {
			return false, nil
		}
		if ahead.IsZero() || ahead.After(deadline) {
			ahead = deadline
		}
		select {
		case <-ctx.Done():
			return false, nil
		case <-s.ctx.Done():
			return false, nil
		case <-changed:
		case <-s.clock.After(max(ahead.Sub(now), time.Millisecond)):
		}
	}
}
