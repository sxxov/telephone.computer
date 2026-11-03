package replica_test

import (
	"context"
	"database/sql"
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
)

var users = []string{
	"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002",
	"00000000-0000-4000-8000-000000000003",
}

// volume makes dir a data directory: control.db, holding a deferred row, and a tenant file per user, each holding a
// row naming its user. Every file was last written an hour ago.
func volume(ctx context.Context, dir string) error {
	control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlName))
	if err != nil {
		return err
	}
	err = errors.Join(controldb.New(control).ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
		Kind: "drill", Key: "k", DueAt: 1, Payload: []byte{},
	}), control.Close(), os.Mkdir(filepath.Join(dir, store.TenantsName), 0o700))
	for _, user := range users {
		err = errors.Join(err, exec(ctx, tenant(dir, user), "CREATE TABLE rows (user TEXT)"),
			exec(ctx, tenant(dir, user), "INSERT INTO rows VALUES (?)", user))
	}
	hourAgo := time.Now().Add(-time.Hour)
	for _, path := range append(tenants(dir), filepath.Join(dir, store.ControlName)) {
		err = errors.Join(err, os.Chtimes(path, hourAgo, hourAgo))
	}
	return err
}

func tenant(dir, user string) string {
	return filepath.Join(dir, store.TenantsName, store.TenantName(user))
}

func tenants(dir string) []string {
	var paths []string
	for _, user := range users {
		paths = append(paths, tenant(dir, user))
	}
	return paths
}

func exec(ctx context.Context, path, query string, args ...any) error {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, query, args...)
	return errors.Join(err, db.Close())
}

func count(ctx context.Context, path, query string) (int, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		return 0, err
	}
	var n int
	return n, errors.Join(db.QueryRowContext(ctx, query).Scan(&n), db.Close())
}

func newReplica(bucket, dir string) *replica.Replica {
	return replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard))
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
		n, err := count(t.Context(), tenant(fresh, user), "SELECT count(*) FROM rows WHERE user = '"+user+"'")
		if err != nil || n != 1 {
			t.Errorf("%s's restored file holds %d of its rows, %v; want 1", user, n, err)
		}
	}
	n, err := count(t.Context(), filepath.Join(fresh, store.ControlName), "SELECT count(*) FROM deferred")
	if err != nil || n != 1 {
		t.Errorf("the restored control.db holds %d deferred rows, %v; want 1", n, err)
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
	stale := tenant(fresh, users[0]) + "-wal"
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
	if err := errors.Join(exec(t.Context(), tenant(dir, users[1]), "INSERT INTO rows VALUES ('again')"),
		os.Chtimes(tenant(dir, users[2]), rounded, rounded)); err != nil {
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

// A removed copy stays removed once its file is gone, and a later pass does not copy a file that has gone.
func TestARemovedCopyStaysRemoved(t *testing.T) {
	t.Parallel()
	bucket, dir := t.TempDir(), t.TempDir()
	r := newReplica(bucket, dir)
	if err := errors.Join(volume(t.Context(), dir), r.Sync(t.Context()), os.Remove(tenant(dir, users[0]))); err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(r.Remove(t.Context(), replica.TenantKey(users[0])), r.Sync(t.Context())); err != nil {
		t.Fatal(err)
	}
	keys, err := r.Keys(t.Context())
	if err != nil || slices.Contains(keys, replica.TenantKey(users[0])) || len(keys) != len(users) {
		t.Fatalf("the bucket holds %q, %v; want control.db and every tenant file but %s's", keys, err, users[0])
	}
}

// A pass copies a file while it is written: the copy is one transaction's state, never half of one, and the pass after
// the writes stop copies the last. Each transaction adds two rows, so a torn copy holds an odd count.
func TestACopyMadeWhileAFileIsWrittenIsConsistent(t *testing.T) {
	t.Parallel()
	bucket, dir := t.TempDir(), t.TempDir()
	if err := volume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	r := newReplica(bucket, dir)
	written := tenant(dir, users[0])
	db, err := sql.Open("sqlite", "file:"+written+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_txlock=immediate")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	ctx, stop := context.WithCancel(t.Context())
	var wg sync.WaitGroup
	wg.Go(func() {
		for ctx.Err() == nil {
			if _, err := db.ExecContext(ctx, "INSERT INTO rows VALUES ('a'), ('b')"); err != nil && ctx.Err() == nil {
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
		if n, err := count(t.Context(), tenant(fresh, users[0]), "SELECT count(*) FROM rows"); err != nil || n%2 != 1 {
			t.Errorf("a copy made during writes holds %d rows, %v; want its own row and whole pairs", n, err)
		}
	}
	stop()
	wg.Wait()
	if err := r.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	fresh := t.TempDir()
	if _, err := newReplica(bucket, fresh).Restore(t.Context()); err != nil {
		t.Fatal(err)
	}
	want, err := count(t.Context(), written, "SELECT count(*) FROM rows")
	got, gotErr := count(t.Context(), tenant(fresh, users[0]), "SELECT count(*) FROM rows")
	if err != nil || gotErr != nil || got != want {
		t.Fatalf("the copy after the writes holds %d rows, the file %d (%v); want the same", got, want,
			errors.Join(err, gotErr))
	}
}
