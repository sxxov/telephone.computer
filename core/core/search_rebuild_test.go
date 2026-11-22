package core

import (
	"errors"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/sqlitetest"
)

func TestSearchRebuildAdvancesOnlyInTheForeground(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		dir := t.TempDir()
		path := filepath.Join(dir, "core.sqlite")
		s, err := store.Open(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		if err := errors.Join(s.Write(ctx, seeded("alice", make([]time.Time, 390)...)), s.Close()); err != nil {
			t.Fatal(err)
		}

		db, err := sqlitetest.Mattn(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := db.Close(); err != nil {
				t.Error(err)
			}
		})
		// The store tests use differing encodings. Here the cursor is enough to observe actual lifecycle work.
		if _, err := db.ExecContext(ctx, `UPDATE search_rebuild SET high_water = (SELECT seq FROM sqlite_sequence WHERE name = 'message')`); err != nil {
			t.Fatal(err)
		}
		cursor := func(want int64) {
			synctest.Wait()
			var got int64
			if err := db.QueryRowContext(ctx, `SELECT cursor FROM search_rebuild`).Scan(&got); err != nil || got != want {
				t.Fatalf("search cursor = %d (%v), want %d", got, err, want)
			}
		}

		c := New(nil, nil, nil)
		t.Cleanup(func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})
		if _, err := c.Start(ctx, &corev1.StartRequest{DataDirectory: dir}); err != nil {
			t.Fatal(err)
		}
		cursor(0)
		if _, err := c.Foreground(ctx, &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		cursor(128)
		if _, err := c.Background(ctx, &corev1.BackgroundRequest{Deadline: in(time.Second)}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		cursor(128)
		if _, err := c.Foreground(ctx, &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		cursor(256)
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		cursor(256)
	})
}
