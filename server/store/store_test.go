package store_test

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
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
