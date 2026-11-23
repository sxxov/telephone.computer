// Package store opens the server's data directory (RFC §7.2): control.db, a SQLite file per tenant under tenants/,
// and the volume marker. Open re-applies the deletion log and migrates every file before the server serves, and any
// failure fails the boot. server/replica copies the files out and back. Each file is opened as a sqltx.File: its one
// writer connection and a pool of read-only connections beside it (RFC §7.2).
//
// The driver is modernc.org/sqlite, SQLite translated to Go, so the image builds with CGO_ENABLED=0. Measured on
// 1,000 tenant files (macOS, arm64): it migrated them in 1.3 to 1.5 s and re-checked them at a later boot in 0.42 s,
// as fast as mattn; an open handle cost 127 KiB (mattn 185, ncruces 325), which matters for the LRU of tenant handles
// on a 256 MB machine; FTS5 is built in; and it registers as "sqlite", so it links beside mattn's "sqlite3", which
// shared/sqlitetest opens. ncruces also registers "sqlite3", and needs FTS5 hooked into every connection. The cost is
// a binary 2.5 MB larger than mattn's.
package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"modernc.org/sqlite" // registers the "sqlite" driver

	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/searchtext"
	"telephone.computer/shared/sqltx"
)

// filesDriver opens every connection to control.db and the tenant files. It is the "sqlite" driver's private
// registration (sqlite.Driver), so its functions reach only the files the server opens: searchtext_index, which
// 0004's migration indexed memory_fts with, pinned to format 7, and searchtext_index_as, with which memory_fts indexes
// a memory's content in each format a rebuild names (RebuildSearchStep).
var filesDriver = searchTextDriver(searchtext.IndexTextAs)

// searchTextDriver is a driver whose connections index text in a format with indexAs.
func searchTextDriver(indexAs func(format int64, text string) (string, error)) *sqlite.Driver {
	d := &sqlite.Driver{}
	d.MustRegisterDeterministicScalarFunction("searchtext_index", 1,
		func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
			text, ok := args[0].(string)
			if !ok {
				return nil, fmt.Errorf("searchtext_index takes text, not %T", args[0])
			}
			return indexAs(7, text)
		})
	d.MustRegisterDeterministicScalarFunction("searchtext_index_as", 2,
		func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
			format, isFormat := args[0].(int64)
			text, isText := args[1].(string)
			if !isFormat || !isText {
				return nil, fmt.Errorf("searchtext_index_as takes a format and text, not %T and %T", args[0], args[1])
			}
			return indexAs(format, text)
		})
	return d
}

// connector opens connections to one file with a driver of this package's.
type connector struct {
	dsn    string
	sqlite *sqlite.Driver
}

func (c connector) Connect(context.Context) (driver.Conn, error) { return c.sqlite.Open(c.dsn) }

func (c connector) Driver() driver.Driver { return c.sqlite }

const (
	// markerName is the volume marker's file name in the data directory.
	markerName = "volume-marker"
	// busyTimeout bounds a wait for another connection's lock on a file, in milliseconds: the replica's snapshots read
	// beside the server's writer.
	busyTimeout = 5000
)

// readersMax bounds each file's read pool. A read is a local indexed lookup, microseconds on the one shared CPU
// staging runs on, so four connections let a long read (a Space search's, later) run without queueing every session
// check behind it. Connections open as reads need them, and at most two stay open idle (database/sql's default), at
// about 127 KiB each.
const readersMax = 4

// Data is the opened data directory.
type Data struct {
	// Control is control.db.
	Control *sqltx.File
	// Tenants are the data directory's tenant files, the server's one Tenants: whatever opens a tenant file takes it,
	// so an erasure's Close closes the file to every holder.
	Tenants *Tenants
	// Migrated is how many tenant files the boot migrated, and Applied how many migrations it applied to them and to
	// control.db.
	Migrated, Applied int
	// Erased is how many tenant files of deleted accounts the boot erased: files a restore brought back.
	Erased int
	// Unfinished is each deleted account whose erasure has not finished, as the deletion log marks it, for the boot to
	// re-queue its steps (RFC §7.7): a restart or a restore may have cut them short.
	Unfinished []string
	// Rebuilding is each user whose tenant file has memory search left to re-index (RebuildSearch): a migration that
	// changed the search format opened a range, or a restart cut a rebuild short.
	Rebuilding []string
	marker     string
}

// Erase erases a deleted user's tenant file: the bucket's copy of it, then the file (replica.Erase).
type Erase func(ctx context.Context, user string) error

// Open opens the data directory dir, which must exist: it writes the volume marker on the first boot, then opens and
// migrates control.db, re-applies its deletion log, reads which erasures are unfinished, and migrates every tenant
// file, one after another. now is the boot time, for the marker.
//
// The deletion log is re-applied at every boot, so after any restore a deleted user's tenant file is erased before the
// server serves (RFC §7.7): erase removes its copy, then the file, so a boot that dies between the two finds the file
// again and finishes. A deleted user with no file costs a stat.
func Open(ctx context.Context, dir string, now time.Time, erase Erase) (*Data, error) {
	d := &Data{marker: filepath.Join(dir, markerName)}
	if err := ensureMarker(d.marker, now); err != nil {
		return nil, err
	}
	var err error
	if d.Control, d.Applied, err = openFile(ctx, filesDriver, filepath.Join(dir, ControlName), control.Migrations); err != nil { // OpenControl, counting what it applies
		return nil, err
	}
	if err := d.eraseDeleted(ctx, dir, erase); err != nil {
		return nil, errors.Join(err, d.Close())
	}
	if err := d.migrateTenants(ctx, dir); err != nil {
		return nil, errors.Join(err, d.Close())
	}
	d.Tenants = NewTenants(dir)
	return d, nil
}

// OpenControl opens and migrates the control.db at path, as Open does: in sqlitetest.New's shape, so the tests of what
// control.db holds open their files the way the server does.
func OpenControl(ctx context.Context, path string) (*sqltx.File, error) {
	f, _, err := openFile(ctx, filesDriver, path, control.Migrations)
	return f, err
}

// OpenTenant opens and migrates the tenant file at path, creating it if need be, as Open does.
func OpenTenant(ctx context.Context, path string) (*sqltx.File, error) {
	f, _, err := openFile(ctx, filesDriver, path, tenant.Migrations)
	return f, err
}

// Close closes control.db.
func (d *Data) Close() error { return d.Control.Close() }

// Marker returns the volume marker, read from the volume.
func (d *Data) Marker() ([]byte, error) { return os.ReadFile(d.marker) }

// eraseDeleted erases the tenant file of every deleted user that has one in the data directory dir, finished or not,
// and keeps which erasures are unfinished.
func (d *Data) eraseDeleted(ctx context.Context, dir string, erase Erase) error {
	var users []string
	if err := d.Control.Read(ctx, func(tx *sql.Tx) (err error) {
		q := controldb.New(tx)
		if users, err = q.DeletedUsers(ctx); err != nil {
			return err
		}
		d.Unfinished, err = q.UnfinishedDeletions(ctx)
		return err
	}); err != nil {
		return err
	}
	for _, user := range users {
		if _, err := os.Stat(TenantPath(dir, user)); errors.Is(err, fs.ErrNotExist) {
			continue
		} else if err != nil {
			return err
		}
		if err := erase(ctx, user); err != nil {
			return fmt.Errorf("erase a deleted user's tenant file: %w", err)
		}
		d.Erased++
	}
	return nil
}

// migrateTenants migrates every tenant file in the data directory dir, and keeps whose has a search rebuild open.
func (d *Data) migrateTenants(ctx context.Context, dir string) error {
	if err := os.Mkdir(filepath.Join(dir, TenantsName), 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	users, err := Users(dir)
	if err != nil {
		return err
	}
	for _, user := range users {
		f, applied, err := openFile(ctx, filesDriver, TenantPath(dir, user), tenant.Migrations)
		if err != nil {
			return err
		}
		open, err := searchRebuildOpen(ctx, f)
		if err := errors.Join(err, f.Close()); err != nil {
			return err
		}
		if open {
			d.Rebuilding = append(d.Rebuilding, user)
		}
		d.Migrated++
		d.Applied += applied
	}
	return nil
}

// openFile opens the SQLite file at path, creating it if it does not exist, and applies its migrations (sqltx.Open),
// returning how many it applied. The writer has WAL, so readers never block it nor it them; a busy timeout, for the
// replicator's checkpoints; foreign keys; synchronous FULL, so a committed transaction survives losing the host, since
// the device's acknowledgement is a committed row (RFC §7.3); secure_delete, so a deleted row's bytes, a deleted
// memory's text or a revoked session's digest, are zeroed as their pages are freed or rewritten, and the WAL takes
// zeroed pages alone, the file once they are checkpointed into it (the file holds the old page until then, and the WAL
// any frame written before the delete, until a checkpoint truncates it, which a call that deletes content runs before
// it answers: sqltx's Checkpoint); and BEGIN IMMEDIATE, so a
// transaction that reads before it writes never fails to upgrade its lock. The readers open the file read-only, once
// the writer has made it WAL, with the same busy timeout. The bucket's copies are VACUUM INTO snapshots, which hold no
// freed page.
func openFile(ctx context.Context, d *sqlite.Driver, path string, migrations fs.FS) (*sqltx.File, int, error) {
	w := sql.OpenDB(connector{sqlite: d, dsn: fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)"+
		"&_pragma=busy_timeout(%d)&_pragma=foreign_keys(1)&_pragma=synchronous(FULL)&_pragma=secure_delete(1)"+
		"&_txlock=immediate", path, busyTimeout)})
	r := sql.OpenDB(connector{sqlite: d, dsn: fmt.Sprintf("file:%s?mode=ro&_pragma=busy_timeout(%d)", path,
		busyTimeout)})
	r.SetMaxOpenConns(readersMax)
	f, applied, err := sqltx.Open(ctx, w, r, migrations)
	if err != nil {
		return nil, 0, fmt.Errorf("migrate %s: %w", path, err)
	}
	return f, applied, nil
}

// ensureMarker writes the marker if it does not exist and otherwise leaves it alone, so /healthz shows a new volume
// id when a deploy lost or swapped the volume. The data directory is never created here: the image has no /data, so
// a machine booted without its volume fails instead of writing to its ephemeral disk.
func ensureMarker(path string, now time.Time) error {
	_, err := os.Stat(path)
	if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	content := fmt.Sprintf("volume %s created %s\n", rand.Text(), now.UTC().Format(time.RFC3339))
	if _, err := WriteFile(path, strings.NewReader(content)); err != nil {
		return fmt.Errorf("write the volume marker (is the volume mounted at %s?): %w", filepath.Dir(path), err)
	}
	return nil
}
