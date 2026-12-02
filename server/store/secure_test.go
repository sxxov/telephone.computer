package store_test

import (
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/server/harness/disk"
	"telephone.computer/server/store"
	"telephone.computer/shared/harness/sink"
)

// A deleted row's bytes leave a tenant file: each page that held them is zeroed as it is freed (secure_delete), so the
// WAL takes zeroed pages alone, and the file once they are checkpointed into it. The text is longer than a page, so
// it spills onto overflow pages, which secure_delete=fast would free as they were. The file holds the text first, from
// a checkpoint, so the scan is seen to find it; the file stays open from the delete to the WAL's scan.
func TestADeletedRowLeavesTheTenantFileAndItsWAL(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	f, err := store.OpenTenant(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	// Closing checkpoints the WAL into the file, and removes it.
	if err := errors.Join(disk.AddRows(t.Context(), f, strings.Repeat(sink.Sentinel+" ", 200)), f.Close()); err != nil {
		t.Fatal(err)
	}
	if _, held, err := sink.FindSentinelInFile(path); err != nil || !held {
		t.Fatalf("the file holds none of the row to begin with (%v)", err)
	}
	if f, err = store.OpenTenant(t.Context(), path); err != nil {
		t.Fatal(err)
	}
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), "DELETE FROM rows")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	wal, _ := store.ListSideFiles(path)
	if form, held, err := sink.FindSentinelInFile(wal); err != nil || held {
		t.Errorf("the WAL holds the deleted row (%s), %v", form, err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	if form, held, err := sink.FindSentinelInFile(path); err != nil || held {
		t.Errorf("after a checkpoint, the file holds the deleted row (%s), %v", form, err)
	}
}

// A row written and deleted while the file stays open leaves the WAL only once it is checkpointed: secure_delete zeroes
// the pages the delete writes, and the WAL keeps the insert's frames before them until a checkpoint (database's
// Checkpoint), which copies the zeroed pages into the file and truncates the WAL.
func TestACheckpointTakesADeletedRowsFramesFromTheWAL(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	f, err := store.OpenTenant(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := f.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := disk.AddRows(t.Context(), f, strings.Repeat(sink.Sentinel+" ", 200)); err != nil {
		t.Fatal(err)
	}
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), "DELETE FROM rows")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	wal, _ := store.ListSideFiles(path)
	if _, held, err := sink.FindSentinelInFile(wal); err != nil || !held {
		t.Fatalf("before the checkpoint, the WAL holds none of the deleted row (%v)", err)
	}
	if err := f.Checkpoint(t.Context()); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{path, wal} {
		if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
			t.Errorf("after the checkpoint, %s holds the deleted row (%s), %v", p, form, err)
		}
	}
}
