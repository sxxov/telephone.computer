package store

import (
	"context"

	coredb "telephone.computer/core/store/gen"
)

// Observe streams an observed query to send until ctx ends or send fails, and returns why. It sends a snapshot of
// read's rows first. After each write commits it reads them again on a WAL reader and sends the Diff from the rows it
// sent last, if they changed. Commits that land during a read or a send are taken together by the next read, so a
// slow screen gets fewer, larger updates and never a stale one.
func Observe[R Row](ctx context.Context, s *Store, read func(context.Context, *coredb.Queries) ([]R, error),
	send func(Update[R]) error) error {
	var sent []R
	for first := true; ; first = false {
		// Taken before the read: a commit after this point wakes the next read even if this read already saw it.
		commit := s.nextCommit()
		var rows []R
		if err := s.Read(ctx, func(q *coredb.Queries) (err error) {
			rows, err = read(ctx, q)
			return err
		}); err != nil {
			return err
		}
		update, changed := Update[R]{Snapshot: true, Rows: rows}, first
		if !first {
			update, changed = Diff(sent, rows)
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
