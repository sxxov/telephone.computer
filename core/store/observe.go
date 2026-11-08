package store

import (
	"context"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// Observe streams an observed query to send, in the responses observed builds, until ctx ends or send fails, and
// returns why. It sends a snapshot of read's rows first. After each write commits it reads them again on a WAL reader
// and sends the Diff from the rows it sent last, if they changed. Commits that land during a read or a send are taken
// together by the next read, so a slow screen gets fewer, larger updates and never a stale one.
func Observe[R corev1.ObservedRow, U corev1.ObservedResponse[R]](ctx context.Context, s *Store,
	read func(context.Context, *coredb.Queries) ([]R, error), observed Observed[R, U], send func(U) error) error {
	var sent []R
	for first := true; ; first = false {
		// Taken before the read: a commit after this point wakes the next read even if this read already saw it.
		commit := s.NextCommit()
		var rows []R
		if err := s.Read(ctx, func(q *coredb.Queries) (err error) {
			rows, err = read(ctx, q)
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
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-commit:
		}
	}
}
