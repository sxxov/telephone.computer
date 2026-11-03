package replica_test

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/server/store"
	"telephone.computer/server/store/storetest"
)

// A bucket that holds tenant files but no control.db has lost the deletion log: restoring the tenant files alone would
// boot a new, empty control.db and serve a deleted user's file. The restore refuses, and writes nothing.
func TestARestoreWithoutControlDBRefuses(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	v := storetest.Volume{Users: users, Deleted: users[:1]}
	if err := errors.Join(v.Build(ctx, lost), newReplica(bucket, lost).Sync(ctx),
		os.Remove(filepath.Join(bucket, store.ControlName))); err != nil {
		t.Fatal(err)
	}
	if restored, err := newReplica(bucket, fresh).Restore(ctx); err == nil {
		t.Fatalf("a bucket without control.db restored %v", restored)
	}
	if found, err := store.Users(fresh); err != nil || len(found) != 0 {
		t.Fatalf("the refused restore wrote the tenant files of %q, %v", found, err)
	}
}

// A restore that fails on a tenant file leaves control.db out, so the next boot restores again, and then whole.
func TestARestoreThatFailsLeavesNoControlDB(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	// A directory holding a file is no place a restored file can be renamed to.
	blocker := filepath.Join(store.TenantPath(fresh, users[1]), "stuck")
	if err := errors.Join(volume(ctx, lost), newReplica(bucket, lost).Sync(ctx), os.MkdirAll(blocker, 0o700)); err != nil {
		t.Fatal(err)
	}
	if _, err := newReplica(bucket, fresh).Restore(ctx); err == nil {
		t.Fatal("a restore renamed a file over a directory")
	}
	if _, err := os.Stat(filepath.Join(fresh, store.ControlName)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("a failed restore left control.db in place, so no boot restores again: %v", err)
	}
	if err := os.RemoveAll(store.TenantPath(fresh, users[1])); err != nil {
		t.Fatal(err)
	}
	if restored, err := newReplica(bucket, fresh).Restore(ctx); err != nil || restored.Files != 1+len(users) {
		t.Fatalf("the next restore copied %v, %v; want every file", restored, err)
	}
}

// Every boot, restoring or not, first removes what a process killed while writing left: a pass's snapshots, which may
// hold a since-deleted user's data, and files written in part.
func TestABootRemovesWhatAKilledProcessLeft(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	for _, tc := range []struct {
		name     string
		restores bool
	}{{"a boot that restores", true}, {"a boot on its own volume", false}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			bucket, lost, dir := t.TempDir(), t.TempDir(), t.TempDir()
			if err := errors.Join(volume(ctx, lost), newReplica(bucket, lost).Sync(ctx)); err != nil {
				t.Fatal(err)
			}
			if !tc.restores {
				dir = lost
			}
			left := []string{
				filepath.Join(dir, ".replica-tmp", "tenants_"+store.TenantName(users[0])),
				store.TenantPath(dir, users[1]) + store.Partial,
				filepath.Join(dir, store.ControlName) + store.Partial,
			}
			for _, p := range left {
				if err := errors.Join(os.MkdirAll(filepath.Dir(p), 0o700), os.WriteFile(p, []byte("left"), 0o600)); err != nil {
					t.Fatal(err)
				}
			}
			restored, err := newReplica(bucket, dir).Restore(ctx)
			if err != nil || (restored.Files > 0) != tc.restores {
				t.Fatalf("Restore = %v, %v", restored, err)
			}
			for _, p := range left {
				if _, err := os.Stat(p); !errors.Is(err, fs.ErrNotExist) {
					t.Errorf("%s survived the boot: %v", p, err)
				}
			}
		})
	}
}
