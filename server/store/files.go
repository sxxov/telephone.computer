package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const (
	// ControlName is control.db's file name in the data directory.
	ControlName = "control.db"
	// TenantsName is the directory of tenant files in the data directory.
	TenantsName = "tenants"
	// Partial ends the name of a file WriteFile is writing beside its place. A boot finds one only when a process was
	// killed while writing it.
	Partial = ".partial"
)

// tenantSuffix ends every tenant file's name, after its user's id.
const tenantSuffix = ".db"

// TenantName is the file name of user's tenant file in TenantsName. It refuses an empty user, by panicking: every
// tenant file is some user's, so no file named by the suffix alone is ever made, which a pass would copy and a
// restore would refuse the bucket for. A user comes from control.db, or from a key restorable admitted, never empty.
func TenantName(user string) string {
	if user == "" {
		panic("store: a tenant file for no user")
	}
	return user + tenantSuffix
}

// TenantPath is the path of user's tenant file in the data directory dir. It refuses an empty user, as TenantName does.
func TenantPath(dir, user string) string { return filepath.Join(dir, TenantsName, TenantName(user)) }

// User is TenantName's inverse: the user whose tenant file's name is name, and whether name ends with the suffix. It
// checks nothing else: a name from outside the server, a key in the bucket, is the restore's to check.
func User(name string) (string, bool) { return strings.CutSuffix(name, tenantSuffix) }

// Users returns the users with a tenant file in the data directory dir, in order.
func Users(dir string) ([]string, error) {
	files, err := filepath.Glob(filepath.Join(dir, TenantsName, "*"+tenantSuffix))
	users := make([]string, 0, len(files))
	for _, f := range files {
		user, _ := User(filepath.Base(f))
		users = append(users, user)
	}
	return users, err
}

// SideFiles are the files SQLite keeps beside the database file at path in WAL mode: its WAL, which holds commits not
// yet checkpointed into the file, and its shared-memory index.
func SideFiles(path string) (wal, shm string) { return path + "-wal", path + "-shm" }

// WriteFile writes r into a file beside path, syncs it, and renames it over path, so path holds either what it held
// before or all of r. It returns how many bytes it wrote. The rename is durable once path's directory is synced.
func WriteFile(path string, r io.Reader) (int64, error) {
	f, err := os.OpenFile(path+Partial, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return 0, err
	}
	n, err := io.Copy(f, r)
	if err == nil {
		err = f.Sync()
	}
	if err := errors.Join(err, f.Close()); err != nil {
		return 0, err
	}
	return n, os.Rename(path+Partial, path)
}

// Snapshot writes a consistent copy of the SQLite file at path into dst, which must not exist, with VACUUM INTO: it
// reads in one transaction, so writers carry on, and copies no free pages. It never creates path: a file that is gone
// is fs.ErrNotExist. The copy is in WAL mode, as every file here is kept, so opening a restored copy writes nothing.
func Snapshot(ctx context.Context, path, dst string) error {
	if err := vacuumInto(ctx, path, dst); err != nil {
		return err
	}
	// VACUUM INTO writes a rollback-journal file; opening it in WAL mode sets the mode in its header.
	copied, err := sql.Open("sqlite", "file:"+dst+"?_pragma=journal_mode(WAL)")
	if err != nil {
		return err
	}
	return errors.Join(copied.PingContext(ctx), copied.Close())
}

func vacuumInto(ctx context.Context, path, dst string) error {
	if _, err := os.Stat(path); err != nil {
		return err
	}
	db, err := sql.Open("sqlite", fmt.Sprintf("file:%s?mode=rw&_pragma=busy_timeout(%d)", path, busyTimeout))
	if err != nil {
		return err
	}
	db.SetMaxOpenConns(1)
	_, err = db.ExecContext(ctx, "VACUUM INTO ?", dst)
	if err := errors.Join(err, db.Close()); err != nil {
		if _, gone := os.Stat(path); errors.Is(gone, fs.ErrNotExist) {
			return gone
		}
		return err
	}
	return nil
}
