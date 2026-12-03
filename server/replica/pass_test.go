package replica_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/harness/disk"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// A change still in the WAL of a file the server holds open is copied, though the main file was last written long ago.
func TestAPassCopiesAChangeHeldInTheWAL(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	if err := makeVolume(ctx, dir); err != nil {
		t.Fatal(err)
	}
	written := store.FormatTenantFilePath(dir, users[0])
	db, err := store.OpenTenant(ctx, written)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	r := newReplica(bucket, dir)
	if err := errors.Join(r.Sync(ctx), disk.AddRows(ctx, db, "in the WAL")); err != nil {
		t.Fatal(err)
	}
	hourAgo := time.Now().Add(-time.Hour)
	if err := errors.Join(os.Chtimes(written, hourAgo, hourAgo), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	fresh := t.TempDir()
	if _, err := newReplica(bucket, fresh).Restore(ctx); err != nil {
		t.Fatal(err)
	}
	if n, err := countRows(ctx, fresh, users[0]); err != nil || n != 2 {
		t.Fatalf("the copy holds %d rows, %v; want 2, the second only in the WAL when the pass ran", n, err)
	}
}

// A write that lands while a pass is still copying other files, to a file the pass had found unchanged, is copied by
// the next pass however long the pass took: a pass of 5,000 files takes longer than the margin.
func TestAWriteDuringALongPassIsCopiedByTheNext(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		bucket, dir := t.TempDir(), t.TempDir()
		r := newReplica(bucket, dir)
		if err := errors.Join(makeVolume(ctx, dir), r.Sync(ctx), changeTwo(ctx, dir)); err != nil {
			t.Fatal(err)
		}
		release, err := hold(ctx, dir, users[2])
		if err != nil {
			t.Fatal(err)
		}
		passed := make(chan error, 1)
		go func() { passed <- r.Sync(ctx) }()
		synctest.Wait() // the pass has copied the rest and waits on the held file
		// The pass began at the bubble's now, which moves only while every goroutine waits, so the pass ends later than
		// it began, once its wait on the held file is over. The write is dated as early as the margin allows, as a
		// coarse clock may: a pass that ended later than its start must not have moved its marker past it.
		dated := time.Now().Add(-replica.Margin)
		written := store.FormatTenantFilePath(dir, users[0])
		err = errors.Join(disk.AddRow(ctx, written, "during the pass"), os.Chtimes(written, dated, dated))
		if err != nil {
			t.Fatal(errors.Join(err, release(), <-passed))
		}
		if err := errors.Join(release(), <-passed, r.Sync(ctx)); err != nil {
			t.Fatal(err)
		}
		fresh := t.TempDir()
		if _, err := newReplica(bucket, fresh).Restore(ctx); err != nil {
			t.Fatal(err)
		}
		if n, err := countRows(ctx, fresh, users[0]); err != nil || n != 2 {
			t.Fatalf("the copy holds %d rows, %v; want 2, the second written during the pass before", n, err)
		}
	})
}

// A control.db pass that takes longer than ControlEvery is logged as an error, so it is reported: control.db then needs
// WAL shipping. One within it, and a tenant files pass of any length, are not.
func TestAControlPassSlowerThanItsIntervalIsAnError(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		put  time.Duration
		slow bool
	}{
		"within its interval": {replica.ControlEvery - time.Second, false},
		"slower":              {replica.ControlEvery + time.Second, true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				dir, log := t.TempDir(), sink.New(t)
				r := replica.MakeSlowedReplica(t.TempDir(), dir, func() { time.Sleep(tc.put) }, logging.New(log))
				if err := errors.Join(makeVolume(t.Context(), dir), r.Sync(t.Context())); err != nil {
					t.Fatal(err)
				}
				line := sink.FormatLine(slog.LevelError, replica.SlowPass) + fmt.Sprintf(`,"set":%q`, store.ControlFile)
				if got := strings.Count(log.String(), line); got != 1 && tc.slow || got != 0 && !tc.slow {
					t.Errorf("a pass whose put took %v logged %d slow passes, want slow %t:\n%s", tc.put, got, tc.slow, log)
				}
				sink.Clean(t, log, fmt.Sprintf(`"msg":"replicated","set":%q`, replica.TenantsSet))
			})
		})
	}
}

// fail makes user's file in dir one no pass can copy, a directory, until the returned mend puts it back as it was.
func fail(dir, user string) (mend func() error, err error) {
	p := store.FormatTenantFilePath(dir, user)
	if err := errors.Join(os.Rename(p, p+".aside"), os.Mkdir(p, 0o700)); err != nil {
		return nil, err
	}
	return func() error { return errors.Join(os.Remove(p), os.Rename(p+".aside", p)) }, nil
}

// A change that a pass cut short by shutdown never reached is copied by the next boot's first pass: the cut pass moves
// no marker, so the change counts as new though it is dated a full margin before the cut pass began.
func TestAChangeAPassCutShortNeverReachedIsCopiedByTheNext(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	if err := errors.Join(makeVolume(ctx, dir), newReplica(bucket, dir).Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	before, err := readCopyTime(bucket, users[0])
	if err != nil {
		t.Fatal(err)
	}
	changed, dated := store.FormatTenantFilePath(dir, users[0]), time.Now().Add(-replica.Margin)
	if err := errors.Join(disk.AddRow(ctx, changed, "before the shutdown"), os.Chtimes(changed, dated, dated)); err != nil {
		t.Fatal(err)
	}
	shutdown, stop := context.WithCancel(ctx)
	stop()
	if err := newReplica(bucket, dir).Sync(shutdown); err == nil {
		t.Fatal("a pass cut short by shutdown succeeded")
	}
	if err := newReplica(bucket, dir).Sync(ctx); err != nil {
		t.Fatal(err)
	}
	if copied, err := readCopyTime(bucket, users[0]); err != nil || !copied.After(before) {
		t.Fatalf("%s's copy dates from %v, %v; want after %v, from the pass after the cut one", users[0], copied, err,
			before)
	}
}

// A file a pass failed to copy is copied by a later pass, though it changed before the failed pass began.
func TestAFileAPassFailedToCopyIsCopiedLater(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	if err := makeVolume(ctx, dir); err != nil {
		t.Fatal(err)
	}
	mend, err := fail(dir, users[1])
	if err != nil {
		t.Fatal(err)
	}
	r := newReplica(bucket, dir)
	if err := r.Sync(ctx); err == nil {
		t.Fatal("a pass copied a directory")
	}
	if err := errors.Join(mend(), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	if keys, err := r.ListKeys(ctx); err != nil || !slices.Contains(keys, replica.FormatTenantKey(users[1])) {
		t.Fatalf("the bucket holds %q, %v; want %s's file, whose first copy failed", keys, err, users[1])
	}
}

// A file that keeps failing holds back no other: the pass that fails it copies the rest and moves its marker, so the
// next copies only what changed since, besides trying the file again. Meanwhile neither the status nor Through counts
// the bucket complete past the last pass that copied everything, and once the file is copied, both move on.
func TestAFileThatKeepsFailingHoldsBackNoOther(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	if through, err := replica.ReadStatusThrough(dir); err != nil || !through.IsZero() {
		t.Fatalf("before any pass, the bucket is complete through %v, %v; want no time", through, err)
	}
	r := newReplica(bucket, dir)
	if err := errors.Join(makeVolume(ctx, dir), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	// Sync's control.db pass comes first, and is the older.
	complete, err := replica.ReadStatusThrough(dir)
	if first := r.ReadStatus().Passes[store.ControlFile].Through; err != nil || complete.IsZero() || !complete.Equal(first) {
		t.Fatalf("after the passes, the bucket is complete through %v, %v; want the older's start, %v", complete, err,
			first)
	}
	tenants := r.ReadStatus().Passes[replica.TenantsSet].Through
	mend, err := fail(dir, users[1])
	if err != nil {
		t.Fatal(err)
	}
	if err := disk.AddRow(ctx, store.FormatTenantFilePath(dir, users[0]), "changed"); err != nil {
		t.Fatal(err)
	}
	if err := r.Sync(ctx); err == nil {
		t.Fatal("a pass copied a directory")
	}
	if copied, err := readCopyTime(bucket, users[0]); err != nil || !copied.After(tenants) {
		t.Errorf("the failing pass copied %s's changed file at %v, %v; want after %v", users[0], copied, err, tenants)
	}
	marker, err := os.Stat(replica.ListMarkers(dir)[1])
	if err != nil || !marker.ModTime().After(tenants) {
		t.Errorf("the failing pass left its marker at %v, %v; want it moved past %v", marker.ModTime(), err, tenants)
	}
	if through, err := replica.ReadStatusThrough(dir); err != nil || !through.IsZero() {
		t.Errorf("with a file failing, the bucket is complete through %v, %v; want no time", through, err)
	}
	if moved := r.ReadStatus().Passes[replica.TenantsSet].Through; !moved.Equal(tenants) {
		t.Errorf("with a file failing, the status moved the tenant files from %v to %v", tenants, moved)
	}
	if err := errors.Join(mend(), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	if through, err := replica.ReadStatusThrough(dir); err != nil || !through.After(complete) {
		t.Errorf("once the file is copied, the bucket is complete through %v, %v; want after %v", through, err, complete)
	}
}

// A pass that starts before its marker's time, while the clock is still behind after stepping back, copies every file:
// a change since may be dated before the marker.
func TestAPassWhileTheClockIsBehindItsMarkerCopiesEverything(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	r := newReplica(bucket, dir)
	if err := errors.Join(makeVolume(ctx, dir), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	ahead := time.Now().Add(time.Hour)
	for _, marker := range replica.ListMarkers(dir) {
		if err := os.Chtimes(marker, ahead, ahead); err != nil {
			t.Fatal(err)
		}
	}
	restarted := newReplica(bucket, dir)
	if err := restarted.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	passes := restarted.ReadStatus().Passes
	if passes[replica.TenantsSet].Copied.Files != len(users) || passes[store.ControlFile].Copied.Files != 1 {
		t.Fatalf("after the clock stepped back, the passes copied %+v; want every file", passes)
	}
}

// After REPLICA names another location, the first pass copies every file there, idle ones too, and the pass after it
// only what changed.
func TestAPassToANewLocationCopiesEveryFileThere(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	old, moved, dir := t.TempDir(), t.TempDir(), t.TempDir()
	if err := errors.Join(makeVolume(ctx, dir), newReplica(old, dir).Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	r := newReplica(moved, dir)
	if err := r.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	keys, err := r.ListKeys(ctx)
	if err != nil || len(keys) != 1+len(users) {
		t.Fatalf("the new location holds %q, %v; want control.db and every tenant file", keys, err)
	}
	again := newReplica(moved, dir)
	if err := again.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	for name, p := range again.ReadStatus().Passes {
		if p.Copied.Files != 0 {
			t.Errorf("the next %s pass to the new location copied %v; want nothing", name, p.Copied)
		}
	}
}
