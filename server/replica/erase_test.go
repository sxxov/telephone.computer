package replica_test

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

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
	if err := errors.Join(volume(ctx, dir), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	file := store.TenantPath(dir, users[0])
	wal, shm := store.SideFiles(file)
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
	keys, err := r.Keys(ctx)
	if err != nil || slices.Contains(keys, replica.TenantKey(users[0])) || len(keys) != len(users) {
		t.Errorf("the bucket holds %q, %v; want control.db and every tenant file but %s's", keys, err, users[0])
	}
	if n, err := rows(ctx, dir, users[1]); err != nil || n != 1 {
		t.Errorf("another user's file holds %d rows, %v; want its row", n, err)
	}
}

// An erasure that cannot remove the copy keeps the file, so the next boot finds it and erases both.
func TestAnErasureThatCannotRemoveTheCopyKeepsTheFile(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	r := newReplica(bucket, dir)
	if err := errors.Join(volume(ctx, dir), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	// A directory holding a file is no file the bucket can remove.
	copied := filepath.Join(bucket, filepath.FromSlash(replica.TenantKey(users[0])))
	if err := errors.Join(os.Remove(copied), os.MkdirAll(filepath.Join(copied, "stuck"), 0o700)); err != nil {
		t.Fatal(err)
	}
	if err := r.Erase(ctx, users[0]); err == nil {
		t.Fatal("Erase succeeded with the copy in place")
	}
	if _, err := os.Stat(store.TenantPath(dir, users[0])); err != nil {
		t.Fatalf("the file went before its copy: %v", err)
	}
	if err := errors.Join(os.RemoveAll(copied), r.Erase(ctx, users[0])); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(store.TenantPath(dir, users[0])); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("the file survived the erasure that finished: %v", err)
	}
}

// Erasing a file while a pass copies it waits for the copy, so the copy does not come back.
func TestAnErasureDuringACopyLeavesNoCopy(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, dir := t.TempDir(), t.TempDir()
	r := newReplica(bucket, dir)
	if err := errors.Join(volume(ctx, dir), r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	before, err := changeTwo(ctx, dir, bucket)
	if err != nil {
		t.Fatal(err)
	}
	release, err := hold(ctx, dir, users[2])
	if err != nil {
		t.Fatal(err)
	}
	passed, erased := make(chan error, 1), make(chan error, 1)
	go func() { passed <- r.Sync(ctx) }()
	if err := copiedAgain(bucket, before); err != nil {
		t.Fatal(errors.Join(err, release(), <-passed))
	}
	go func() { erased <- r.Erase(ctx, users[2]) }()
	early := false
	select {
	case err := <-erased:
		early = true
		erased <- err
	case <-time.After(100 * time.Millisecond):
	}
	if err := errors.Join(release(), <-passed, <-erased, r.Sync(ctx)); err != nil {
		t.Fatal(err)
	}
	if early {
		t.Error("Erase returned while a copy of the file was in flight")
	}
	if keys, err := r.Keys(ctx); err != nil || slices.Contains(keys, replica.TenantKey(users[2])) {
		t.Fatalf("the bucket holds %q, %v; want no copy of the erased %s", keys, err, users[2])
	}
}
