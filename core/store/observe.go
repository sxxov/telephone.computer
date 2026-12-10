package store

import (
	"context"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// Observe streams an observed query to send, in the responses observed builds, until ctx ends or send fails, and
// returns why. read takes the instant it reads at, now, and returns the query's rows and the next instant they change
// by the clock alone, or the zero time when only a write changes them. Observe sends a snapshot of read's rows first.
// After each write commits, or at that instant, whichever comes first, it reads them again on a WAL reader and sends
// the Diff from the rows it sent last, if they changed. Commits that land during a read or a send are taken together
// by the next read, so a slow screen gets fewer, larger updates and never a stale one.
func Observe[R corev1.ObservedRow, U corev1.ObservedResponse[R]](ctx context.Context, s *Store,
	read func(ctx context.Context, q *coredb.Queries, now time.Time) ([]R, time.Time, error),
	observed ObservedDiff[R, U], send func(U) error) error {
	return observe(ctx, s, func(ctx context.Context, q *coredb.Queries, now time.Time) ([]R, time.Time, <-chan struct{},
		error) {
		rows, changes, err := read(ctx, q, now)
		return rows, changes, nil, err
	}, observed, send)
}

func observe[R corev1.ObservedRow, U corev1.ObservedResponse[R]](ctx context.Context, s *Store,
	read func(ctx context.Context, q *coredb.Queries, now time.Time) ([]R, time.Time, <-chan struct{}, error),
	observed ObservedDiff[R, U], send func(U) error) error {
	var sent []R
	for first := true; ; first = false {
		// Taken before the read: a commit after this point wakes the next read even if this read already saw it.
		commit := s.WaitNextCommit()
		now := time.Now()
		var rows []R
		var changes time.Time
		var wake <-chan struct{}
		if err := s.Read(ctx, func(q *coredb.Queries) (err error) {
			rows, changes, wake, err = read(ctx, q, now)
			return err
		}); err != nil {
			return err
		}
		update, changed := observed(true, rows, nil), first
		if !first {
			update, changed = Diff(sent, rows, observed)
		}
		if changed {
			if err := send(update); err != nil {
				return err
			}
		}
		sent = rows
		if err := waitForChange(ctx, commit, wake, changes); err != nil {
			return err
		}
	}
}

func waitForChange(ctx context.Context, commit, wake <-chan struct{}, at time.Time) error {
	var clock <-chan time.Time
	if !at.IsZero() {
		timer := time.NewTimer(time.Until(at))
		defer timer.Stop()
		clock = timer.C
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-commit:
	case <-wake:
	case <-clock:
	}
	return nil
}
