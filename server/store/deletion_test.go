package store_test

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"slices"
	"testing"

	"telephone.computer/server/store"
	"telephone.computer/server/store/storetest"
)

// keep erases nothing: the boots that pass it have no deleted user.
var keep store.Erase = func(context.Context, string) error { return errors.New("no user is deleted here") }

const (
	deleted = "00000000-0000-4000-8000-00000000000d"
	never   = "00000000-0000-4000-8000-00000000000e" // deleted, but no restore brought their file back
	kept    = "00000000-0000-4000-8000-00000000000f"
)

// deletedVolume makes dir a data directory as a restore leaves it: control.db logs two deleted users, and the tenant
// files of one of them and of a user who was not deleted are back.
func deletedVolume(ctx context.Context, dir string) error {
	return storetest.Volume{Users: []string{deleted, kept}, Deleted: []string{deleted, never}}.Build(ctx, dir)
}

// The boot erases a deleted user's restored file, its replica first, and leaves everyone else's.
func TestABootErasesWhatARestoreBroughtBackOfADeletedUser(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := deletedVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	file := store.TenantPath(dir, deleted)
	var erased []string
	data, err := store.Open(t.Context(), dir, boot, func(_ context.Context, user string) error {
		if _, err := os.Stat(file); err != nil {
			t.Errorf("the replica of %s is erased after its file: %v", user, err)
		}
		erased = append(erased, user)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	if !slices.Equal(erased, []string{deleted}) || data.Erased != 1 || data.Tenants != 1 {
		t.Fatalf("the boot erased the replicas of %q (%d files), migrating %d; want %s's alone, then 1 file", erased,
			data.Erased, data.Tenants, deleted)
	}
	if _, err := os.Stat(file); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("%s survived the boot: %v", file, err)
	}
	if _, err := os.Stat(store.TenantPath(dir, kept)); err != nil {
		t.Errorf("the file of a user who was not deleted: %v", err)
	}
}

// A replica the boot cannot erase fails it before it serves, keeping the file, so the next boot erases both.
func TestABootThatCannotEraseAReplicaFailsAndKeepsTheFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := deletedVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	_, err := store.Open(t.Context(), dir, boot, func(context.Context, string) error { return errors.New("bucket down") })
	if err == nil {
		t.Fatal("the boot served with a deleted user's replica in place")
	}
	if _, err := os.Stat(store.TenantPath(dir, deleted)); err != nil {
		t.Fatalf("the file went before its replica: %v", err)
	}
}
