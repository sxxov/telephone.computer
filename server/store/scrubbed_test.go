package store_test

import (
	"database/sql"
	"errors"
	"log/slog"
	"sync"
	"testing"
	"testing/synctest"

	"connectrpc.com/connect"

	"telephone.computer/server/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// An erasing write whose WAL a reader holds past the busy timeout answers Unavailable with ErrNotScrubbed, logs
// NotScrubbed with the error's class alone, and keeps its change; once the reader is gone, a checkpoint truncates.
func TestAnEraseThatCannotTruncateTheWALAnswersUnavailable(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, log := t.Context(), sink.New(t)
		f := control.Open(t)
		logger := logging.New(log)
		if err := f.Write(ctx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, "INSERT INTO deletion_log (user_id, deleted_at) VALUES ('ana', 1)")
			return err
		}); err != nil {
			t.Fatal(err)
		}
		reading, release := make(chan struct{}), make(chan struct{})
		var reader sync.WaitGroup
		reader.Go(func() {
			if err := f.Read(ctx, func(tx *sql.Tx) error {
				var n int
				err := tx.QueryRowContext(ctx, "SELECT count(*) FROM deletion_log").Scan(&n) // its snapshot
				close(reading)
				<-release
				return err
			}); err != nil {
				t.Error(err)
			}
		})
		<-reading
		err := store.EraseScrubbed(ctx, f, logger, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, "DELETE FROM deletion_log")
			return err
		})
		if connect.CodeOf(err) != connect.CodeUnavailable || !errors.Is(err, store.ErrNotScrubbed) {
			t.Fatalf("EraseScrubbed with a reader on the WAL = %v; want Unavailable, %v", err, store.ErrNotScrubbed)
		}
		sink.Await(t, log, sink.FormatLine(slog.LevelError, store.NotScrubbed)+`,"err_class"`)
		var left int
		if err := f.Read(ctx, func(tx *sql.Tx) error {
			return tx.QueryRowContext(ctx, "SELECT count(*) FROM deletion_log").Scan(&left)
		}); err != nil || left != 0 {
			t.Errorf("the log keeps %d rows, %v; want the change to stand", left, err)
		}
		close(release)
		reader.Wait()
		if err := store.CheckpointScrubbed(ctx, f, logger); err != nil {
			t.Errorf("CheckpointScrubbed once the reader is gone = %v", err)
		}
	})
}
