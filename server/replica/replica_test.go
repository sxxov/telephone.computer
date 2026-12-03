package replica

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"

	"telephone.computer/server/config"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/logging"
)

var users = []string{
	"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002",
	"00000000-0000-4000-8000-000000000003",
}

// makeVolume makes dir a data directory: control.db, holding a deferred row, and a tenant file per user, each holding a
// row naming its user. Every file was last written an hour ago.
func makeVolume(ctx context.Context, dir string) error {
	return disk.Volume{Users: users, Deferred: 1, Dated: time.Now().Add(-time.Hour)}.Build(ctx, dir)
}

func newReplica(bucket, dir string) *Replica {
	return New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard))
}

func countRows(ctx context.Context, dir, user string) (int, error) {
	found, err := disk.ReadRows(ctx, store.FormatTenantFilePath(dir, user))
	return len(found), err
}

func readCopyTime(bucket, user string) (time.Time, error) {
	fi, err := os.Stat(filepath.Join(bucket, filepath.FromSlash(FormatTenantKey(user))))
	if err != nil {
		return time.Time{}, err
	}
	return fi.ModTime(), nil
}

// hold locks user's file in dir against readers too, in a connection of its own, until release, so a pass copying the
// file waits for it. In WAL mode only the exclusive locking mode keeps readers out.
func hold(ctx context.Context, dir, user string) (release func() error, err error) {
	db, err := sql.Open("sqlite", store.FormatTenantFilePath(dir, user))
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

// changeTwo changes the files of users[1] and users[2] in dir.
//
// In a synctest bubble, a pass that copies the file hold holds waits in SQLite's busy handler, whose timer the bubble
// counts as durably blocked, so synctest.Wait returns once the pass has copied every other file and waits on that one.
// The file system dates SQLite's writes by the real clock, though, decades ahead of the bubble's, so in a bubble every
// pass counts every file SQLite wrote as changed.
func changeTwo(ctx context.Context, dir string) error {
	return errors.Join(disk.AddRow(ctx, store.FormatTenantFilePath(dir, users[1]), "changed"),
		disk.AddRow(ctx, store.FormatTenantFilePath(dir, users[2]), "changed"))
}

// What a pass copies comes back whole on a new volume: control.db last, every tenant file, each with its rows.
func TestARestoreBringsBackEveryFileAPassCopied(t *testing.T) {
	t.Parallel()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	if err := makeVolume(t.Context(), lost); err != nil {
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
	if restored.Files != 1+len(users) || restored.Bytes == 0 {
		t.Fatalf("Restore copied %v; want control.db and %d tenant files", restored, len(users))
	}
	for _, user := range users {
		found, err := disk.ReadRows(t.Context(), store.FormatTenantFilePath(fresh, user))
		if err != nil || !slices.Equal(found, []string{user}) {
			t.Errorf("%s's restored file holds %q, %v; want its row", user, found, err)
		}
	}
	control, err := store.OpenControl(t.Context(), filepath.Join(fresh, store.ControlFile))
	if err != nil {
		t.Fatal(err)
	}
	var due []controldb.ListDueDeferredRow
	err = control.Read(t.Context(), func(tx *sql.Tx) (err error) {
		due, err = controldb.New(tx).ListDueDeferred(t.Context(), controldb.ListDueDeferredParams{DueAt: 1, Limit: 10})
		return err
	})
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
	if err := errors.Join(makeVolume(t.Context(), lost), open(t.Context(), lost)); err != nil {
		t.Fatal(err)
	}
	if err := newReplica(bucket, lost).Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	if left, err := filepath.Glob(filepath.Join(lost, TmpName, "*")); err != nil || len(left) != 0 {
		t.Errorf("the passes left %q of their snapshots, %v; want nothing", left, err)
	}
	restoring := newReplica(bucket, fresh)
	if _, err := restoring.Restore(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(open(t.Context(), fresh), restoring.Sync(t.Context())); err != nil {
		t.Fatal(err)
	}
	for name, p := range restoring.ReadStatus().Passes {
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
	if err := errors.Join(makeVolume(t.Context(), lost), newReplica(bucket, lost).Sync(t.Context()),
		os.Mkdir(filepath.Join(fresh, store.TenantFiles), 0o700)); err != nil {
		t.Fatal(err)
	}
	stale, _ := store.ListSideFiles(store.FormatTenantFilePath(fresh, users[0]))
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
	if err := makeVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	first := newReplica(bucket, dir)
	if err := first.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	through := first.ReadStatus().Passes[TenantsSet].Through
	rounded := through.Add(-time.Second)
	if err := errors.Join(disk.AddRow(t.Context(), store.FormatTenantFilePath(dir, users[1]), "again"),
		os.Chtimes(store.FormatTenantFilePath(dir, users[2]), rounded, rounded)); err != nil {
		t.Fatal(err)
	}
	restarted := newReplica(bucket, dir)
	if err := restarted.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	passes := restarted.ReadStatus().Passes
	if got := passes[TenantsSet].Copied.Files; got != 2 {
		t.Errorf("after a restart, a pass copied %d tenant files; want the changed one and the one dated just before", got)
	}
	if got := passes[store.ControlFile]; got.Copied.Files != 0 || !got.Through.After(through) {
		t.Errorf("after a restart, the control.db pass %+v; want nothing copied, through a later time", got)
	}
}

// A pass copies a file while it is written: the copy is one transaction's state, never half of one, and the pass after
// the writes stop copies the last. Each transaction adds two rows, so a torn copy holds an even count.
func TestACopyMadeWhileAFileIsWrittenIsConsistent(t *testing.T) {
	t.Parallel()
	bucket, dir := t.TempDir(), t.TempDir()
	if err := makeVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	r := newReplica(bucket, dir)
	db, err := store.OpenTenant(t.Context(), store.FormatTenantFilePath(dir, users[0]))
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(t.Context())
	var wg sync.WaitGroup
	wg.Go(func() {
		for ctx.Err() == nil {
			if err := disk.AddRows(ctx, db, "a", "b"); err != nil && ctx.Err() == nil {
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
		if n, err := countRows(t.Context(), fresh, users[0]); err != nil || n%2 != 1 {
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
	want, err := countRows(t.Context(), dir, users[0])
	got, gotErr := countRows(t.Context(), fresh, users[0])
	if err != nil || gotErr != nil || got != want {
		t.Fatalf("the copy after the writes holds %d rows, the file %d (%v); want the same", got, want,
			errors.Join(err, gotErr))
	}
}

// listMarkers lists the paths of the passes' markers in the data directory dir.
func listMarkers(dir string) []string {
	paths := make([]string, len(sets))
	for i, s := range sets {
		paths[i] = filepath.Join(dir, s.marker)
	}
	return paths
}

// makeListedReplica returns the replica of the data directory dir whose bucket lists keys, holding under each its own
// name, and takes nothing: a listing that whoever holds the bucket's keys may have written, which no directory can
// list.
func makeListedReplica(dir string, keys ...string) *Replica {
	r := New(config.Replica{Dir: "/listed"}, dir, logging.New(io.Discard))
	r.bucket = listed(keys)
	return r
}

// makeSlowedReplica returns the replica of the data directory dir in the directory bucket, logging to logger, whose
// every put first calls wait: an upload over a slow link, as long as wait takes.
func makeSlowedReplica(bucket, dir string, wait func(), logger *slog.Logger) *Replica {
	r := New(config.Replica{Dir: bucket}, dir, logger)
	r.bucket = slowed{r.bucket, wait}
	return r
}

type slowed struct {
	bucket
	wait func()
}

func (s slowed) put(ctx context.Context, key string, f *os.File, size int64) error {
	s.wait()
	return s.bucket.put(ctx, key, f, size)
}

// readCredentials reads what the bucket c names signs its requests with.
func readCredentials(ctx context.Context, c config.Replica) (aws.Credentials, error) {
	b, ok := newBucket(c).(s3Bucket)
	if !ok {
		return aws.Credentials{}, errors.New("no bucket: a directory")
	}
	return b.client.Options().Credentials.Retrieve(ctx)
}

type listed []string

func (listed) put(context.Context, string, *os.File, int64) error {
	return errors.New("a listing takes nothing")
}

func (listed) open(_ context.Context, key string) (io.ReadCloser, error) {
	return io.NopCloser(strings.NewReader(key)), nil
}

func (l listed) list(context.Context) ([]string, error) { return l, nil }

func (listed) remove(context.Context, string) error { return nil }

func (listed) readVersioning(context.Context) (string, error) { return "", nil }
