package disk_test

import (
	"database/sql"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"telephone.computer/server/harness/disk"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
)

var users = []string{"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"}

// readModTime is when the file at path was last written.
func readModTime(path string) (time.Time, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return time.Time{}, err
	}
	return fi.ModTime(), nil
}

// Build makes the data directory a Volume describes, as the server opens it: control.db holding the due deferred work
// and the deletion log, a tenant file per user holding their id, and, for a dated volume, every file last written then.
func TestBuildMakesTheDataDirectoryAVolumeDescribes(t *testing.T) {
	t.Parallel()
	for name, v := range map[string]disk.Volume{
		"an empty volume": {},
		"users, a deleted user and due work, dated": {
			Users: users, Deleted: []string{"00000000-0000-4000-8000-000000000009"}, Deferred: 2,
			Dated: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx, dir := t.Context(), t.TempDir()
			if err := v.Build(ctx, dir); err != nil {
				t.Fatal(err)
			}
			control := filepath.Join(dir, store.ControlFile)
			files := []string{control}
			for _, user := range v.Users {
				files = append(files, store.FormatTenantFilePath(dir, user))
			}
			for _, f := range files {
				if when, err := readModTime(f); err != nil || (!v.Dated.IsZero() && !when.Equal(v.Dated)) {
					t.Errorf("%s was last written %v, %v; want %v", f, when, err, v.Dated)
				}
			}
			if found, err := store.ListTenantFiles(dir); err != nil || !slices.Equal(found, v.Users) {
				t.Errorf("the volume holds the tenant files of %q, %v; want %q", found, err, v.Users)
			}
			for _, user := range v.Users {
				found, err := disk.ReadRows(ctx, store.FormatTenantFilePath(dir, user))
				if err != nil || !slices.Equal(found, []string{user}) {
					t.Errorf("%s's file holds %q, %v; want its id", user, found, err)
				}
			}
			db, err := store.OpenControl(ctx, control)
			if err != nil {
				t.Fatal(err)
			}
			var deleted []string
			var due []controldb.ListDueDeferredRow
			err = db.Read(ctx, func(tx *sql.Tx) (err error) {
				q := controldb.New(tx)
				if deleted, err = q.ListDeletedUsers(ctx); err != nil {
					return err
				}
				due, err = q.ListDueDeferred(ctx, controldb.ListDueDeferredParams{DueAt: 1, Limit: 10})
				return err
			})
			if err := errors.Join(err, db.Close()); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(deleted, v.Deleted) || len(due) != v.Deferred {
				t.Errorf("control.db logs %q deleted and holds %d due rows; want %q and %d", deleted, len(due), v.Deleted,
					v.Deferred)
			}
		})
	}
}

// Rows reads back, in order, the rows AddRow and AddRows added, and makes no file where there is none.
func TestRowsReadsBackWhatWasAdded(t *testing.T) {
	t.Parallel()
	ctx, dir := t.Context(), t.TempDir()
	path := filepath.Join(dir, store.FormatTenantFile(users[0]))
	if err := disk.AddRow(ctx, path, "first"); err != nil {
		t.Fatal(err)
	}
	db, err := store.OpenTenant(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(disk.AddRows(ctx, db, "second", "third"), db.Close()); err != nil {
		t.Fatal(err)
	}
	found, err := disk.ReadRows(ctx, path)
	if err != nil || !slices.Equal(found, []string{"first", "second", "third"}) {
		t.Errorf("Rows = %q, %v; want first, second and third", found, err)
	}
	missing := filepath.Join(dir, store.FormatTenantFile(users[1]))
	if found, err := disk.ReadRows(ctx, missing); !errors.Is(err, fs.ErrNotExist) || found != nil {
		t.Errorf("Rows of no file = %q, %v; want fs.ErrNotExist", found, err)
	}
	if _, err := os.Stat(missing); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("Rows made %s: %v", missing, err)
	}
}
