package store_test

import (
	"context"
	"errors"
	"os"
	"slices"
	"testing"

	"telephone.computer/server/harness/disk"
	"telephone.computer/server/store"
)

// keep erases nothing: the boots that pass it have no deleted user.
var keep store.Erase = func(context.Context, string) error { return errors.New("no user is deleted here") }

const (
	deleted = "00000000-0000-4000-8000-00000000000d"
	never   = "00000000-0000-4000-8000-00000000000e" // deleted, but no restore brought their file back
	kept    = "00000000-0000-4000-8000-00000000000f"
)

// prepareDeletedVolume makes dir a data directory as a restore leaves it: control.db logs two deleted users, and the
// tenant files of one of them and of a user who was not deleted are back.
func prepareDeletedVolume(ctx context.Context, dir string) error {
	return disk.Volume{Users: []string{deleted, kept}, Deleted: []string{deleted, never}}.Build(ctx, dir)
}

// The boot erases the file a restore brought back of a deleted user, and only theirs, before it migrates the rest.
func TestABootErasesWhatARestoreBroughtBackOfADeletedUser(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := prepareDeletedVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	var erased []string
	data, err := store.Open(t.Context(), dir, boot, func(_ context.Context, user string) error {
		erased = append(erased, user)
		return os.Remove(store.FormatTenantFilePath(dir, user))
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	if !slices.Equal(erased, []string{deleted}) || data.Erased != 1 || data.Migrated != 1 {
		t.Fatalf("the boot erased %q (%d files), migrating %d; want %s's file alone, then 1 file", erased, data.Erased,
			data.Migrated, deleted)
	}
	if _, err := os.Stat(store.FormatTenantFilePath(dir, kept)); err != nil {
		t.Errorf("the file of a user who was not deleted: %v", err)
	}
	if !slices.Equal(data.Unfinished, []string{deleted, never}) {
		t.Errorf("the boot reads the unfinished erasures as %q; want both deletions', whose steps no one ran", data.Unfinished)
	}
}

// A deleted user's file the boot cannot erase fails it before it serves, so the next boot erases it.
func TestABootThatCannotEraseADeletedUsersFileFails(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := prepareDeletedVolume(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	_, err := store.Open(t.Context(), dir, boot, func(context.Context, string) error { return errors.New("bucket down") })
	if err == nil {
		t.Fatal("the boot served with a deleted user's file in place")
	}
}
