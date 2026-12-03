package replica_test

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/harness/disk"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
)

// A bucket that holds tenant files but no control.db has lost the deletion log: restoring the tenant files alone would
// boot a new, empty control.db and serve a deleted user's file. The restore refuses, and writes nothing.
func TestARestoreWithoutControlDBRefuses(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	v := disk.Volume{Users: users, Deleted: users[:1]}
	if err := errors.Join(v.Build(ctx, lost), newReplica(bucket, lost).Sync(ctx),
		os.Remove(filepath.Join(bucket, store.ControlFile))); err != nil {
		t.Fatal(err)
	}
	if restored, err := newReplica(bucket, fresh).Restore(ctx); err == nil {
		t.Fatalf("a bucket without control.db restored %v", restored)
	}
	if found, err := store.ListTenantFiles(fresh); err != nil || len(found) != 0 {
		t.Fatalf("the refused restore wrote the tenant files of %q, %v", found, err)
	}
}

// listWritten lists the files under root.
func listWritten(root string) ([]string, error) {
	var files []string
	err := filepath.WalkDir(root, func(p string, e fs.DirEntry, err error) error {
		if err == nil && !e.IsDir() {
			files = append(files, p)
		}
		return err
	})
	return files, err
}

// The bucket's listing is a boundary: a key that is neither control.db nor a user's tenant file fails the boot, which
// writes nothing, inside the data directory or out of it.
func TestARestoreRefusesAKeyThatIsNoFileOfTheServers(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ name, key string }{
		{"a key above the prefix", "../../escaped"},
		{"a tenant key that climbs out", "tenants/../../outside.db"},
		{"a tenant file with no user", "tenants/.db"},
		{"a tenant file below a directory", "tenants/a/b.db"},
		{"another file at the root", "volume-marker"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			root := t.TempDir()
			dir := filepath.Join(root, "volume", "data")
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			listing := replica.MakeListedReplica(dir, store.ControlFile, replica.FormatTenantKey(users[0]), tc.key)
			if restored, err := listing.Restore(t.Context()); err == nil {
				t.Errorf("a listing holding %q restored %v", tc.key, restored)
			}
			if files, err := listWritten(root); err != nil || len(files) != 0 {
				t.Errorf("the refused restore wrote %q, %v", files, err)
			}
		})
	}
}

// A directory bucket holding a file the server never copies fails the boot too, which writes nothing.
func TestARestoreRefusesAStrayFileInTheBucket(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	if err := errors.Join(makeVolume(ctx, lost), newReplica(bucket, lost).Sync(ctx),
		os.WriteFile(filepath.Join(bucket, "volume-marker"), []byte("stray"), 0o600)); err != nil {
		t.Fatal(err)
	}
	if restored, err := newReplica(bucket, fresh).Restore(ctx); err == nil {
		t.Errorf("a bucket holding a stray volume-marker restored %v", restored)
	}
	if files, err := listWritten(fresh); err != nil || len(files) != 0 {
		t.Errorf("the refused restore wrote %q, %v", files, err)
	}
}

// Every key a pass writes is one a restore takes, whatever else the server and SQLite leave in the tenants folder:
// files of other kinds and a tenant file's side files. One stray key would make every later restore refuse the bucket.
func TestEveryKeyAPassWritesIsOneARestoreTakes(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	if err := makeVolume(ctx, lost); err != nil {
		t.Fatal(err)
	}
	tenants := filepath.Join(lost, store.TenantFiles)
	err := errors.Join(os.WriteFile(filepath.Join(tenants, "notes.txt"), []byte("stray"), 0o600),
		os.WriteFile(store.FormatTenantFilePath(lost, users[0])+"-journal", []byte("stray"), 0o600))
	if err != nil {
		t.Fatal(err)
	}
	if err := newReplica(bucket, lost).Sync(ctx); err != nil {
		t.Fatal(err)
	}
	if restored, err := newReplica(bucket, fresh).Restore(ctx); err != nil || restored.Files != 1+len(users) {
		t.Fatalf("Restore = %v, %v; want control.db and the %d users' tenant files", restored, err, len(users))
	}
}

// A restore that fails on a tenant file leaves control.db out, so the next boot restores again, and then whole.
func TestARestoreThatFailsLeavesNoControlDB(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
	// A directory holding a file is no place a restored file can be renamed to.
	blocker := filepath.Join(store.FormatTenantFilePath(fresh, users[1]), "stuck")
	if err := errors.Join(makeVolume(ctx, lost), newReplica(bucket, lost).Sync(ctx), os.MkdirAll(blocker, 0o700)); err != nil {
		t.Fatal(err)
	}
	if _, err := newReplica(bucket, fresh).Restore(ctx); err == nil {
		t.Fatal("a restore renamed a file over a directory")
	}
	if _, err := os.Stat(filepath.Join(fresh, store.ControlFile)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("a failed restore left control.db in place, so no boot restores again: %v", err)
	}
	if err := os.RemoveAll(store.FormatTenantFilePath(fresh, users[1])); err != nil {
		t.Fatal(err)
	}
	if restored, err := newReplica(bucket, fresh).Restore(ctx); err != nil || restored.Files != 1+len(users) {
		t.Fatalf("the next restore copied %v, %v; want every file", restored, err)
	}
}

// A restore records when it began before it writes a file, so a restore that dies before control.db is in place
// leaves the record, which the next boot's restore replaces. A boot that restores nothing changes no record, and a
// volume never restored has none.
func TestARestoreRecordsWhenItBegan(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		bucket, lost, fresh := t.TempDir(), t.TempDir(), t.TempDir()
		blocker := filepath.Join(store.FormatTenantFilePath(fresh, users[1]), "stuck")
		if err := errors.Join(makeVolume(ctx, lost), newReplica(bucket, lost).Sync(ctx), os.MkdirAll(blocker, 0o700)); err != nil {
			t.Fatal(err)
		}
		at := func(dir string) time.Time {
			at, err := replica.ReadRestoredMarker(dir)
			if err != nil {
				t.Fatal(err)
			}
			return at
		}
		if got := at(fresh); !got.IsZero() {
			t.Fatalf("before any restore, ReadRestoredMarker = %v; want none", got)
		}
		died := time.Now()
		if _, err := newReplica(bucket, fresh).Restore(ctx); err == nil {
			t.Fatal("a restore renamed a file over a directory")
		}
		if got := at(fresh); !got.Equal(died) {
			t.Errorf("after a restore that died, ReadRestoredMarker = %v; want %v, when it began", got, died)
		}
		time.Sleep(time.Minute)
		if err := os.RemoveAll(store.FormatTenantFilePath(fresh, users[1])); err != nil {
			t.Fatal(err)
		}
		whole := time.Now()
		if _, err := newReplica(bucket, fresh).Restore(ctx); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Minute)
		if _, err := newReplica(bucket, fresh).Restore(ctx); err != nil {
			t.Fatal(err)
		}
		if got := at(fresh); !got.Equal(whole) {
			t.Errorf("after the restore that finished and a boot that restored nothing, ReadRestoredMarker = %v; want %v", got,
				whole)
		}
		if got := at(lost); !got.IsZero() {
			t.Errorf("on a volume never restored, ReadRestoredMarker = %v; want none", got)
		}
	})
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
			if err := errors.Join(makeVolume(ctx, lost), newReplica(bucket, lost).Sync(ctx)); err != nil {
				t.Fatal(err)
			}
			if !tc.restores {
				dir = lost
			}
			left := []string{
				filepath.Join(dir, replica.TmpName, "a snapshot"),
				store.FormatTenantFilePath(dir, users[1]) + store.PartialFile,
				filepath.Join(dir, store.ControlFile) + store.PartialFile,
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
