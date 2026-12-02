package replica_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
)

// write commits a write to control.db, open as f: a deferred row keyed key.
func write(ctx context.Context, f *database.File, key string) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
			Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: key, DueAt: 1, Payload: []byte{},
		})
	})
}

// restoreKeys restores bucket into fresh, a new data directory, as the boot after losing the host does, and returns
// the keys of the deferred rows its control.db holds.
func restoreKeys(ctx context.Context, bucket, fresh string) ([]string, error) {
	if _, err := newReplica(bucket, fresh).Restore(ctx); err != nil {
		return nil, err
	}
	control, err := store.OpenControl(ctx, filepath.Join(fresh, store.ControlFile))
	if err != nil {
		return nil, err
	}
	var due []controldb.ListDueDeferredRow
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		due, err = controldb.New(tx).ListDueDeferred(ctx, controldb.ListDueDeferredParams{DueAt: 1, Limit: 1000})
		return err
	})
	keys := make([]string, len(due))
	for i, row := range due {
		keys[i] = row.Key
	}
	return keys, errors.Join(err, control.Close())
}

// runPasses starts r's passes, the first of each set at once, until ctx ends; stop ends them and waits for them.
func runPasses(ctx context.Context, r *replica.Replica) (stop func()) {
	ctx, cancel := context.WithCancel(ctx)
	var wg sync.WaitGroup
	wg.Go(func() { r.Run(ctx) })
	return func() { cancel(); wg.Wait() }
}

// AwaitLanded answers once a copy holding the write is in the bucket, which a restore then brings back, and asks for
// that pass at once: it answers before the next tick would have started one.
func TestLandedAnswersOnceTheBucketHoldsTheWrite(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		bucket, dir := t.TempDir(), t.TempDir()
		if err := makeVolume(ctx, dir); err != nil {
			t.Fatal(err)
		}
		r := newReplica(bucket, dir)
		stop := runPasses(t.Context(), r)
		defer stop()
		synctest.Wait() // the first passes have copied everything, and Run waits for its tickers
		control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = control.Close() }()
		if err := write(ctx, control, "removed access"); err != nil {
			t.Fatal(err)
		}
		asked := time.Now()
		if err := r.AwaitLanded(ctx); err != nil {
			t.Fatal(err)
		}
		if waited := time.Since(asked); waited >= replica.ControlEvery {
			t.Errorf("Landed waited %v, for the tick; want the pass it asks for, at once", waited)
		}
		if keys, err := restoreKeys(t.Context(), bucket, t.TempDir()); err != nil || !slices.Contains(keys, "removed access") {
			t.Errorf("a restore after Landed brings back %q, %v; want the write", keys, err)
		}
	})
}

// A pass that fails to copy control.db is no landing: AwaitLanded refuses with Unavailable once LandedWithin has
// passed, and the write stands; a caller who gives up sooner gets their own deadline. Once the bucket takes copies
// again, the retry answers, and the bucket holds the write.
func TestLandedRefusesWhileTheBucketTakesNoCopy(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		bucket, dir := t.TempDir(), t.TempDir()
		r := newReplica(bucket, dir)
		if err := errors.Join(makeVolume(ctx, dir), r.Sync(ctx)); err != nil {
			t.Fatal(err)
		}
		// A directory holding a file is no place a copy can be put.
		copied := filepath.Join(bucket, store.ControlFile)
		if err := errors.Join(os.Remove(copied), os.MkdirAll(filepath.Join(copied, "stuck"), 0o700)); err != nil {
			t.Fatal(err)
		}
		stop := runPasses(t.Context(), r)
		defer stop()
		control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = control.Close() }()
		if err := write(ctx, control, "removed access"); err != nil {
			t.Fatal(err)
		}
		asked := time.Now()
		err = r.AwaitLanded(ctx)
		if connect.CodeOf(err) != connect.CodeUnavailable || !errors.Is(err, replica.ErrNotLanded) {
			t.Fatalf("Landed while the bucket takes no copy = %v; want Unavailable, %v", err, replica.ErrNotLanded)
		}
		if waited := time.Since(asked); waited != replica.LandedWithin {
			t.Errorf("Landed refused after %v; want %v", waited, replica.LandedWithin)
		}
		seconds := strconv.FormatInt(int64(replica.LandedWithin/time.Second), 10)
		if !strings.Contains(err.Error(), "within "+seconds+" seconds,") {
			t.Errorf("Landed refused with %q; want it to say how long it waited, %v", err, replica.LandedWithin)
		}
		impatient, cancel := context.WithTimeout(ctx, time.Second)
		defer cancel()
		if err := r.AwaitLanded(impatient); !errors.Is(err, context.DeadlineExceeded) || errors.Is(err, replica.ErrNotLanded) {
			t.Errorf("Landed for a caller who gave up first = %v; want the caller's own deadline", err)
		}
		if err := os.RemoveAll(copied); err != nil {
			t.Fatal(err)
		}
		if err := r.AwaitLanded(ctx); err != nil {
			t.Fatalf("Landed once the bucket takes copies again = %v", err)
		}
		if keys, err := restoreKeys(t.Context(), bucket, t.TempDir()); err != nil || !slices.Contains(keys, "removed access") {
			t.Errorf("a restore after the retry brings back %q, %v; want the write", keys, err)
		}
	})
}

// Writers racing each other and the passes each get their answer only once the bucket holds their own write: a pass
// that began before a write committed never counts as its landing.
func TestEveryLandedWriteIsInTheBucket(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		bucket, dir := t.TempDir(), t.TempDir()
		if err := makeVolume(ctx, dir); err != nil {
			t.Fatal(err)
		}
		r := newReplica(bucket, dir)
		stop := runPasses(t.Context(), r)
		defer stop()
		control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = control.Close() }()
		var wg sync.WaitGroup
		for i := range 8 {
			wg.Go(func() {
				key := "write " + strconv.Itoa(i)
				if err := errors.Join(write(ctx, control, key), r.AwaitLanded(ctx)); err != nil {
					t.Errorf("%s: %v", key, err)
					return
				}
				if keys, err := restoreKeys(t.Context(), bucket, t.TempDir()); err != nil || !slices.Contains(keys, key) {
					t.Errorf("a restore once %s landed brings back %q, %v; want it", key, keys, err)
				}
			})
		}
		wg.Wait()
	})
}
