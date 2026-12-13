package lifecycle

import (
	"database/sql"
	"errors"
	"io"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/tokenizer/rebuild"
)

func TestSearchRebuildAdvancesOnlyInTheForeground(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		c, db := startLifecycleOverStaleIndex(t, 390)
		assertSearchCursor(t, db, 0)
		if _, err := c.Foreground(ctx, &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		assertSearchCursor(t, db, rebuild.Batch)
		if _, err := c.Background(ctx, &corev1.BackgroundRequest{Deadline: stampDeadline(time.Second)}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		assertSearchCursor(t, db, rebuild.Batch)
		if _, err := c.Foreground(ctx, &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		assertSearchCursor(t, db, 256)
		if err := c.Close(func() {}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		assertSearchCursor(t, db, 256)
	})
}

func TestSearchRebuildRetriesOnTheNextForegroundAfterAStepError(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		c, db := startLifecycleOverStaleIndex(t, 1)
		// An unknown source format makes SQLite reject the step before its cursor can advance.
		if _, err := db.ExecContext(ctx, `UPDATE search_rebuild SET source = 0`); err != nil {
			t.Fatal(err)
		}
		if _, err := c.Foreground(ctx, &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		assertSearchCursor(t, db, 0)

		if _, err := db.ExecContext(ctx, `UPDATE search_rebuild SET source = target`); err != nil {
			t.Fatal(err)
		}
		if _, err := c.Foreground(ctx, &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		assertSearchCursor(t, db, 1)
	})
}

func startLifecycleOverStaleIndex(t *testing.T, count int) (*Service, *sql.DB) {
	ctx := t.Context()
	dir := t.TempDir()
	path := filepath.Join(dir, "core.sqlite")
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(s.Write(ctx, backend.SeedHistory("alice", make([]time.Time, count)...)), s.Close()); err != nil {
		t.Fatal(err)
	}

	db, err := templates.OpenMattn(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	// The store tests use differing encodings. Here the cursor is enough to observe actual lifecycle work.
	if _, err := db.ExecContext(ctx,
		`UPDATE search_rebuild SET high_water = (SELECT seq FROM sqlite_sequence WHERE name = 'message')`); err != nil {
		t.Fatal(err)
	}

	c := New(nil, nil, nil, logging.New(io.Discard), nil)
	t.Cleanup(func() {
		if err := c.Close(func() {}); err != nil {
			t.Error(err)
		}
	})
	if _, err := c.Start(ctx, &corev1.StartRequest{DataDirectory: dir}); err != nil {
		t.Fatal(err)
	}
	return c, db
}

func assertSearchCursor(t *testing.T, db *sql.DB, want int64) {
	synctest.Wait()
	var got int64
	if err := db.QueryRowContext(t.Context(), `SELECT cursor FROM search_rebuild`).Scan(&got); err != nil || got != want {
		t.Fatalf("search cursor = %d (%v), want %d", got, err, want)
	}
}
