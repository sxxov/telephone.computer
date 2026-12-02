package replica_test

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"testing/synctest"

	"telephone.computer/server/replica"
	"telephone.computer/server/store"
)

// Erase removes a user's copy, then their file with its side files, and no one else's; a second Erase has nothing left
// to do, and a later pass copies nothing back.
func TestAnErasureRemovesTheCopyAndTheFile(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	r := newReplica(bucket, dir)
	if err := errors.Join(makeVolume(ctx, dir), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	file := store.FormatTenantFilePath(dir, users[0])
	wal, shm := store.ListSideFiles(file)
	if err := errors.Join(os.WriteFile(wal, []byte("frames"), 0o600), os.WriteFile(shm, []byte("index"), 0o600)); err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(r.Erase(ctx, users[0]), r.Erase(ctx, users[0]), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{file, wal, shm} {
		if _, err := os.Stat(p); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s survived its erasure: %v", p, err)
		}
	}
	keys, err := r.ListKeys(ctx)
	if err != nil || slices.Contains(keys, replica.FormatTenantKey(users[0])) || len(keys) != len(users) {
		t.Errorf("the bucket holds %q, %v; want control.db and every tenant file but %s's", keys, err, users[0])
	}
	if n, err := countRows(ctx, dir, users[1]); err != nil || n != 1 {
		t.Errorf("another user's file holds %d rows, %v; want its row", n, err)
	}
}

// An erasure that cannot remove the copy keeps the file, so the next boot finds it and erases both.
func TestAnErasureThatCannotRemoveTheCopyKeepsTheFile(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	r := newReplica(bucket, dir)
	if err := errors.Join(makeVolume(ctx, dir), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	// A directory holding a file is no file the bucket can remove.
	copied := filepath.Join(bucket, filepath.FromSlash(replica.FormatTenantKey(users[0])))
	if err := errors.Join(os.Remove(copied), os.MkdirAll(filepath.Join(copied, "stuck"), 0o700)); err != nil {
		t.Fatal(err)
	}
	if err := r.Erase(ctx, users[0]); err == nil {
		t.Fatal("Erase succeeded with the copy in place")
	}
	if _, err := os.Stat(store.FormatTenantFilePath(dir, users[0])); err != nil {
		t.Fatalf("the file went before its copy: %v", err)
	}
	if err := errors.Join(os.RemoveAll(copied), r.Erase(ctx, users[0])); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(store.FormatTenantFilePath(dir, users[0])); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("the file survived the erasure that finished: %v", err)
	}
}

// Erasing a file while a pass copies it waits for the copy, so the copy does not come back.
func TestAnErasureDuringACopyLeavesNoCopy(t *testing.T) {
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
		passed, erased := make(chan error, 1), make(chan error, 1)
		go func() { passed <- r.Sync(ctx) }()
		synctest.Wait() // the pass has copied the rest and waits on the held file
		go func() { erased <- r.Erase(ctx, users[2]) }()
		synctest.Wait()
		select {
		case err := <-erased:
			t.Errorf("Erase returned %v while a copy of the file was in flight", err)
			erased <- err
		default:
		}
		if err := errors.Join(release(), <-passed, <-erased, r.Sync(ctx)); err != nil {
			t.Fatal(err)
		}
		if keys, err := r.ListKeys(ctx); err != nil || slices.Contains(keys, replica.FormatTenantKey(users[2])) {
			t.Fatalf("the bucket holds %q, %v; want no copy of the erased %s", keys, err, users[2])
		}
	})
}

// An erasure that shutdown cuts short while a pass copies the file stops waiting for the key at once and changes
// nothing, so the file still witnesses the unfinished erasure, and the next erasure finishes it.
func TestAnErasureCutShortWhileACopyHoldsTheFileFinishesNextTime(t *testing.T) {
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
		passed, erased := make(chan error, 1), make(chan error, 1)
		go func() { passed <- r.Sync(ctx) }()
		synctest.Wait() // the pass has copied the rest and waits on the held file, holding its key
		shutdown, stop := context.WithCancel(ctx)
		go func() { erased <- r.Erase(shutdown, users[2]) }()
		synctest.Wait() // Erase waits for the key
		stop()
		synctest.Wait()
		select {
		case err := <-erased:
			if !errors.Is(err, context.Canceled) {
				t.Errorf("the cut erasure returned %v; want context.Canceled", err)
			}
		default:
			t.Error("Erase still waits for the key after its context ended")
		}
		if err := errors.Join(release(), <-passed); err != nil {
			t.Fatal(err)
		}
		file := store.FormatTenantFilePath(dir, users[2])
		if _, err := os.Stat(file); err != nil {
			t.Fatalf("the cut erasure removed the file, its witness: %v", err)
		}
		if keys, err := r.ListKeys(ctx); err != nil || !slices.Contains(keys, replica.FormatTenantKey(users[2])) {
			t.Fatalf("after the cut erasure the bucket holds %q, %v; want the copy still there", keys, err)
		}
		if err := r.Erase(ctx, users[2]); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(file); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("the file survived the erasure that finished: %v", err)
		}
		if keys, err := r.ListKeys(ctx); err != nil || slices.Contains(keys, replica.FormatTenantKey(users[2])) {
			t.Fatalf("the bucket holds %q, %v; want no copy of the erased %s", keys, err, users[2])
		}
	})
}
