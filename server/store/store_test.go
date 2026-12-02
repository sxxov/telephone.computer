package store_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
)

var boot = time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// A read is answered from the last commit while a write transaction is open: the read pool waits neither for the
// writer's one connection nor for its transaction, and it writes nothing itself. In the bubble, a read that waited
// would fail the test at once, as a deadlock.
func TestAReadIsAnsweredWhileAWriteTransactionIsOpen(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		schedule := func(key string) func(*sql.Tx) error {
			return func(tx *sql.Tx) error {
				return controldb.New(tx).ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
					Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: key, DueAt: 1, Payload: []byte{},
				})
			}
		}
		read := func() (n int, err error) {
			err = f.Read(t.Context(), func(tx *sql.Tx) error {
				rows, err := controldb.New(tx).ListDueDeferred(t.Context(), controldb.ListDueDeferredParams{DueAt: 2, Limit: 10})
				n = len(rows)
				return err
			})
			return n, err
		}
		if err := f.Write(t.Context(), schedule("committed")); err != nil {
			t.Fatal(err)
		}
		if err := f.Write(t.Context(), func(tx *sql.Tx) error {
			if err := schedule("open")(tx); err != nil {
				return err
			}
			if n, err := read(); err != nil || n != 1 {
				t.Errorf("a read during the write saw %d rows, %v; want the 1 committed", n, err)
			}
			if err := f.Read(t.Context(), func(tx *sql.Tx) error {
				_, err := tx.ExecContext(t.Context(), "DELETE FROM deferred")
				return err
			}); err == nil {
				t.Error("the read pool deleted a row, want it read-only")
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		if n, err := read(); err != nil || n != 2 {
			t.Errorf("a read after the commit saw %d rows, %v; want 2", n, err)
		}
	})
}

func TestTheMarkerSurvivesAReboot(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	first, err := store.Open(t.Context(), dir, boot, keep)
	if err != nil {
		t.Fatal(err)
	}
	written, err := first.ReadMarker()
	if err != nil || first.Close() != nil {
		t.Fatal(err)
	}
	second, err := store.Open(t.Context(), dir, boot.Add(time.Hour), keep)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = second.Close() })
	read, err := second.ReadMarker()
	if err != nil {
		t.Fatal(err)
	}
	if string(read) != string(written) || !strings.Contains(string(read), "created 2026-11-04T09:00:00Z") {
		t.Fatalf("the second boot reads %q, want the first boot's %q", read, written)
	}
}

func TestBootFailsWithoutTheVolume(t *testing.T) {
	t.Parallel()
	_, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "unmounted"), boot, keep)
	if err == nil || !strings.Contains(err.Error(), "is the volume mounted") {
		t.Fatalf("Open without the data directory: %v, want a failure naming the volume", err)
	}
}

// A file that cannot be migrated fails the boot, naming the file, so a deploy with it never serves.
func TestBootFailsOnAFileItCannotMigrate(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	tenants := filepath.Join(dir, "tenants")
	bad := filepath.Join(tenants, "00000000-0000-4000-8000-000000000002.db")
	if err := os.Mkdir(tenants, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bad, []byte(strings.Repeat("not a database ", 512)), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := store.Open(t.Context(), dir, boot, keep)
	if err == nil || !strings.Contains(err.Error(), bad) {
		t.Fatalf("Open over a corrupt tenant file: %v, want a failure naming it", err)
	}
}

// Every file records what it applied, so the next boot applies nothing and only checks.
func TestASecondBootAppliesNothing(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "tenants"), 0o700); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"} {
		if err := os.WriteFile(filepath.Join(dir, "tenants", id+".db"), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	first, err := store.Open(t.Context(), dir, boot, keep)
	if err != nil || first.Close() != nil {
		t.Fatal(err)
	}
	second, err := store.Open(t.Context(), dir, boot, keep)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = second.Close() })
	if first.Migrated != 2 || first.Applied == 0 || second.Migrated != 2 || second.Applied != 0 {
		t.Fatalf("boots migrated %d files applying %d, then %d applying %d; want 2 files, then nothing applied",
			first.Migrated, first.Applied, second.Migrated, second.Applied)
	}
}

// keep erases nothing: the boots that pass it have no deleted user.
var keep store.Erase = func(context.Context, string) error { return errors.New("no user is deleted here") }

const (
	deleted = "00000000-0000-4000-8000-00000000000d"
	never   = "00000000-0000-4000-8000-00000000000e" // deleted, but no restore brought their file back
	kept    = "00000000-0000-4000-8000-00000000000f"
)

// prepareDeletedVolume makes dir a data directory as a restore leaves it: control.db logs two deleted users, and the
// tenant files of one of them and of a user who was not deleted are back.
func prepareDeletedVolume(ctx context.Context, dir string) error {
	return disk.Volume{Users: []string{deleted, kept}, Deleted: []string{deleted, never}}.Build(ctx, dir)
}

// The boot erases the file a restore brought back of a deleted user, and only theirs, before it migrates the rest.
func TestABootErasesWhatARestoreBroughtBackOfADeletedUser(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := prepareDeletedVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	var erased []string
	data, err := store.Open(t.Context(), dir, boot, func(_ context.Context, user string) error {
		erased = append(erased, user)
		return os.Remove(store.FormatTenantFilePath(dir, user))
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	if !slices.Equal(erased, []string{deleted}) || data.Erased != 1 || data.Migrated != 1 {
		t.Fatalf("the boot erased %q (%d files), migrating %d; want %s's file alone, then 1 file", erased, data.Erased,
			data.Migrated, deleted)
	}
	if _, err := os.Stat(store.FormatTenantFilePath(dir, kept)); err != nil {
		t.Errorf("the file of a user who was not deleted: %v", err)
	}
	if !slices.Equal(data.Unfinished, []string{deleted, never}) {
		t.Errorf("the boot reads the unfinished erasures as %q; want both deletions', whose steps no one ran", data.Unfinished)
	}
}

// A deleted user's file the boot cannot erase fails it before it serves, so the next boot erases it.
func TestABootThatCannotEraseADeletedUsersFileFails(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := prepareDeletedVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	_, err := store.Open(t.Context(), dir, boot, func(context.Context, string) error { return errors.New("bucket down") })
	if err == nil {
		t.Fatal("the boot served with a deleted user's file in place")
	}
}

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
