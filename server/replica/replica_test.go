package replica_test

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/storetest"
)

var users = []string{
	"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002",
	"00000000-0000-4000-8000-000000000003",
}

// volume makes dir a data directory: control.db, holding a deferred row, and a tenant file per user, each holding a
// row naming its user. Every file was last written an hour ago.
func volume(ctx context.Context, dir string) error {
	return storetest.Volume{Users: users, Deferred: 1, Dated: time.Now().Add(-time.Hour)}.Build(ctx, dir)
}

func newReplica(bucket, dir string) *replica.Replica {
	return replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard))
}

// rows counts the rows of user's tenant file in dir.
func rows(ctx context.Context, dir, user string) (int, error) {
	found, err := storetest.Rows(ctx, store.TenantPath(dir, user))
	return len(found), err
}

// copyTime is when the bucket's copy of user's file was written.
func copyTime(bucket, user string) (time.Time, error) {
	fi, err := os.Stat(filepath.Join(bucket, filepath.FromSlash(replica.TenantKey(user))))
	if err != nil {
		return time.Time{}, err
	}
	return fi.ModTime(), nil
}

// hold locks user's file in dir against readers too, in a connection of its own, until release, so a pass copying the
// file waits for it. In WAL mode only the exclusive locking mode keeps readers out.
func hold(ctx context.Context, dir, user string) (release func() error, err error) {
	db, err := store.OpenTenant(ctx, store.TenantPath(dir, user))
	if err != nil {
		return nil, err
	}
	conn, err := db.Conn(ctx)
	if err == nil {
		_, err = conn.ExecContext(ctx, "PRAGMA locking_mode = EXCLUSIVE")
	}
	if err == nil {
		_, err = conn.ExecContext(ctx, "BEGIN EXCLUSIVE")
	}
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return func() error {
		_, err := conn.ExecContext(context.WithoutCancel(ctx), "ROLLBACK")
		return errors.Join(err, conn.Close(), db.Close())
	}, nil
}

// changeTwo changes the files of users[1] and users[2] in dir, returning when the bucket's copy of users[1]'s was
// written.
func changeTwo(ctx context.Context, dir, bucket string) (time.Time, error) {
	copied, err := copyTime(bucket, users[1])
	if err != nil {
		return time.Time{}, err
	}
	return copied, errors.Join(storetest.AddRow(ctx, store.TenantPath(dir, users[1]), "changed"),
		storetest.AddRow(ctx, store.TenantPath(dir, users[2]), "changed"))
}

// copiedAgain waits, up to 4 s, until the bucket's copy of users[1]'s file is newer than before: a pass in flight has
// listed its files and is copying them.
func copiedAgain(bucket string, before time.Time) error {
	tick := time.NewTicker(5 * time.Millisecond)
	defer tick.Stop()
	deadline := time.After(4 * time.Second)
	for {
		if copied, err := copyTime(bucket, users[1]); err == nil && copied.After(before) {
			return nil
		}
		select {
		case <-tick.C:
		case <-deadline:
			return errors.New("no pass copied " + users[1] + "'s file again")
		}
	}
}

// What a pass copies comes back whole on a new volume: control.db last, every tenant file, each with its rows.
func TestARestoreBringsBackEveryFileAPassCopied(t *testing.T) {
	t.Parallel()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	if err := volume(t.Context(), lost); err != nil {
		t.Fatal(err)
	}
	if err := newReplica(bucket, lost).Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	restoring := newReplica(bucket, fresh)
	restored, err := restoring.Restore(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if restored.Files != 1+len(users) || restored.Bytes == 0 || restoring.Status().Restored != restored {
		t.Fatalf("Restore copied %v, status %v; want control.db and %d tenant files", restored,
			restoring.Status().Restored, len(users))
	}
	for _, user := range users {
		found, err := storetest.Rows(t.Context(), store.TenantPath(fresh, user))
		if err != nil || !slices.Equal(found, []string{user}) {
			t.Errorf("%s's restored file holds %q, %v; want its row", user, found, err)
		}
	}
	control, err := store.OpenControl(t.Context(), filepath.Join(fresh, store.ControlName))
	if err != nil {
		t.Fatal(err)
	}
	due, err := controldb.New(control).DueDeferred(t.Context(), controldb.DueDeferredParams{DueAt: 1, Limit: 10})
	if err := errors.Join(err, control.Close()); err != nil || len(due) != 1 {
		t.Errorf("the restored control.db holds %d deferred rows, %v; want 1", len(due), err)
	}
	if again, err := restoring.Restore(t.Context()); err != nil || again.Files != 0 {
		t.Errorf("a boot with control.db restored %v, %v; want nothing", again, err)
	}
}

// A restored volume's first passes copy only what its boot changed: a file the boot opens unchanged is not copied
// again, though the restore wrote it a moment before.
func TestTheFirstPassesAfterARestoreCopyOnlyWhatTheBootChanged(t *testing.T) {
	t.Parallel()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	if err := errors.Join(volume(t.Context(), lost), open(t.Context(), lost)); err != nil {
		t.Fatal(err)
	}
	if err := newReplica(bucket, lost).Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	if left, err := filepath.Glob(filepath.Join(lost, ".replica-tmp", "*")); err != nil || len(left) != 0 {
		t.Errorf("the passes left %q of their snapshots, %v; want nothing", left, err)
	}
	restoring := newReplica(bucket, fresh)
	if _, err := restoring.Restore(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(open(t.Context(), fresh), restoring.Sync(t.Context())); err != nil {
		t.Fatal(err)
	}
	for name, p := range restoring.Status().Passes {
		if p.Copied.Files != 0 {
			t.Errorf("the first %s pass after the restore copied %v; want nothing", name, p.Copied)
		}
	}
}

// open opens the data directory dir as a boot does, migrating every file, and closes it.
func open(ctx context.Context, dir string) error {
	data, err := store.Open(ctx, dir, time.Now(), func(context.Context, string) error { return nil })
	if err != nil {
		return err
	}
	return data.Close()
}

// The first boot of all, on an empty volume with an empty bucket, restores nothing and writes nothing.
func TestARestoreFromAnEmptyBucketStartsFresh(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	restored, err := newReplica(t.TempDir(), dir).Restore(t.Context())
	entries, readErr := os.ReadDir(dir)
	if err != nil || readErr != nil || restored.Files != 0 || len(entries) != 0 {
		t.Fatalf("Restore = %v, %v, leaving %v; want nothing", restored, errors.Join(err, readErr), entries)
	}
}

// A WAL left beside a restored file is not its own: it goes, or it would replay over the copy.
func TestARestoreRemovesAStaleWAL(t *testing.T) {
	t.Parallel()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	if err := errors.Join(volume(t.Context(), lost), newReplica(bucket, lost).Sync(t.Context()),
		os.Mkdir(filepath.Join(fresh, store.TenantsName), 0o700)); err != nil {
		t.Fatal(err)
	}
	stale, _ := store.SideFiles(store.TenantPath(fresh, users[0]))
	if err := os.WriteFile(stale, []byte(strings.Repeat("not this file's frames", 100)), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := newReplica(bucket, fresh).Restore(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(stale); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("the stale WAL survived the restore: %v", err)
	}
}

// A pass copies only the files that changed since the last complete pass, also after a restart, and copies again a
// file whose change the file system may have dated just before that pass.
func TestAPassCopiesWhatChangedSinceTheLastPassAcrossARestart(t *testing.T) {
	t.Parallel()
	bucket, dir := t.TempDir(), t.TempDir()
	if err := volume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	first := newReplica(bucket, dir)
	if err := first.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	through := first.Status().Passes["tenant files"].Through
	rounded := through.Add(-time.Second)
	if err := errors.Join(storetest.AddRow(t.Context(), store.TenantPath(dir, users[1]), "again"),
		os.Chtimes(store.TenantPath(dir, users[2]), rounded, rounded)); err != nil {
		t.Fatal(err)
	}
	restarted := newReplica(bucket, dir)
	if err := restarted.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	passes := restarted.Status().Passes
	if got := passes["tenant files"].Copied.Files; got != 2 {
		t.Errorf("after a restart, a pass copied %d tenant files; want the changed one and the one dated just before", got)
	}
	if got := passes[store.ControlName]; got.Copied.Files != 0 || !got.Through.After(through) {
		t.Errorf("after a restart, the control.db pass %+v; want nothing copied, through a later time", got)
	}
}

// A pass copies a file while it is written: the copy is one transaction's state, never half of one, and the pass after
// the writes stop copies the last. Each transaction adds two rows, so a torn copy holds an even count.
func TestACopyMadeWhileAFileIsWrittenIsConsistent(t *testing.T) {
	t.Parallel()
	bucket, dir := t.TempDir(), t.TempDir()
	if err := volume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	r := newReplica(bucket, dir)
	db, err := store.OpenTenant(t.Context(), store.TenantPath(dir, users[0]))
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(t.Context())
	var wg sync.WaitGroup
	wg.Go(func() {
		for ctx.Err() == nil {
			if err := storetest.AddRows(ctx, db, "a", "b"); err != nil && ctx.Err() == nil {
				t.Errorf("write: %v", err)
				return
			}
		}
	})
	for range 5 {
		if err := r.Sync(t.Context()); err != nil {
			t.Error(err)
		}
		fresh := t.TempDir()
		if _, err := newReplica(bucket, fresh).Restore(t.Context()); err != nil {
			t.Fatal(err)
		}
		if n, err := rows(t.Context(), fresh, users[0]); err != nil || n%2 != 1 {
			t.Errorf("a copy made during writes holds %d rows, %v; want its own row and whole pairs", n, err)
		}
	}
	stop()
	wg.Wait()
	if err := errors.Join(db.Close(), r.Sync(t.Context())); err != nil {
		t.Fatal(err)
	}
	fresh := t.TempDir()
	if _, err := newReplica(bucket, fresh).Restore(t.Context()); err != nil {
		t.Fatal(err)
	}
	want, err := rows(t.Context(), dir, users[0])
	got, gotErr := rows(t.Context(), fresh, users[0])
	if err != nil || gotErr != nil || got != want {
		t.Fatalf("the copy after the writes holds %d rows, the file %d (%v); want the same", got, want,
			errors.Join(err, gotErr))
	}
}
