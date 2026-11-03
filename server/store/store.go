// Package store opens the server's data directory (RFC §7.2): control.db, a SQLite file per tenant under tenants/,
// and the volume marker. Open re-applies the deletion log and migrates every file before the server serves, and any
// failure fails the boot. server/replica copies the files out and back.
//
// Reads share the one writer connection for now: only the boot and the deferred ticker read. The first read path adds
// RFC §7.2's read pool beside it.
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
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite" // registers the "sqlite" driver

	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/migrate"
)

const (
	// markerName is the volume marker's file name in the data directory.
	markerName = "volume-marker"
	// busyTimeout bounds a wait for another connection's lock on a file, in milliseconds: the replica's snapshots read
	// beside the server's writer.
	busyTimeout = 5000
)

// Data is the opened data directory.
type Data struct {
	// Control is control.db, through its one connection: every write to the file is serialized here.
	Control *sql.DB
	// Tenants is how many tenant files the boot migrated, and Applied how many migrations it applied to them and to
	// control.db.
	Tenants, Applied int
	// Erased is how many tenant files of deleted accounts the boot erased: files a restore brought back.
	Erased int
	marker string
}

// Erase removes a deleted user's copy outside the volume: their tenant file's replica.
type Erase func(ctx context.Context, user string) error

// Open opens the data directory dir, which must exist: it writes the volume marker on the first boot, then opens and
// migrates control.db, re-applies its deletion log, and migrates every tenant file, one after another. now is the
// boot time, for the marker.
//
// The deletion log is re-applied at every boot, so after any restore a deleted user's tenant file is erased before the
// server serves (RFC §7.7): erase first removes its replica, then the file goes, so a boot that dies between the two
// finds the file again and finishes. Erasing a file nobody restored costs a stat.
func Open(ctx context.Context, dir string, now time.Time, erase Erase) (*Data, error) {
	d := &Data{marker: filepath.Join(dir, markerName)}
	if err := ensureMarker(d.marker, now); err != nil {
		return nil, err
	}
	var err error
	if d.Control, d.Applied, err = openFile(ctx, filepath.Join(dir, ControlName), control.Migrations); err != nil { // OpenControl, counting what it applies
		return nil, err
	}
	if err := d.eraseDeleted(ctx, dir, erase); err != nil {
		return nil, errors.Join(err, d.Close())
	}
	if err := d.migrateTenants(ctx, dir); err != nil {
		return nil, errors.Join(err, d.Close())
	}
	return d, nil
}

// OpenControl opens and migrates the control.db at path, as Open does: in sqlitetest.New's shape, so the tests of what
// control.db holds open their files the way the server does.
func OpenControl(ctx context.Context, path string) (*sql.DB, error) {
	db, _, err := openFile(ctx, path, control.Migrations)
	return db, err
}

// OpenTenant opens and migrates the tenant file at path, creating it if need be, as Open does.
func OpenTenant(ctx context.Context, path string) (*sql.DB, error) {
	db, _, err := openFile(ctx, path, tenant.Migrations)
	return db, err
}

// Close closes control.db.
func (d *Data) Close() error { return d.Control.Close() }

// Marker returns the volume marker, read from the volume.
func (d *Data) Marker() ([]byte, error) { return os.ReadFile(d.marker) }

// eraseDeleted erases the tenant file of every deleted user that has one in the data directory dir, with its side
// files.
func (d *Data) eraseDeleted(ctx context.Context, dir string, erase Erase) error {
	users, err := controldb.New(d.Control).DeletedUsers(ctx)
	if err != nil {
		return err
	}
	for _, user := range users {
		path := TenantPath(dir, user)
		if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
			continue
		} else if err != nil {
			return err
		}
		if err := erase(ctx, user); err != nil {
			return fmt.Errorf("erase a deleted user's replica: %w", err)
		}
		wal, shm := SideFiles(path)
		for _, p := range []string{wal, shm, path} {
			if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
		d.Erased++
	}
	return nil
}

// migrateTenants migrates every tenant file in the data directory dir.
func (d *Data) migrateTenants(ctx context.Context, dir string) error {
	if err := os.Mkdir(filepath.Join(dir, TenantsName), 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	users, err := Users(dir)
	if err != nil {
		return err
	}
	for _, user := range users {
		db, applied, err := openFile(ctx, TenantPath(dir, user), tenant.Migrations)
		if err == nil {
			err = db.Close()
		}
		if err != nil {
			return err
		}
		d.Tenants++
		d.Applied += applied
	}
	return nil
}

// openFile opens the SQLite file at path, creating it if it does not exist, with one connection, and applies its
// migrations. The connection uses WAL, so readers never block the writer; a busy timeout, for the replicator's
// checkpoints; foreign keys; synchronous FULL, so a committed transaction survives losing the host, since the
// device's acknowledgement is a committed row (RFC §7.3); and BEGIN IMMEDIATE, so a transaction that reads before it
// writes never fails to upgrade its lock.
func openFile(ctx context.Context, path string, migrations fs.FS) (*sql.DB, int, error) {
	db, err := sql.Open("sqlite", fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(%d)"+
		"&_pragma=foreign_keys(1)&_pragma=synchronous(FULL)&_txlock=immediate", path, busyTimeout))
	if err != nil {
		return nil, 0, err
	}
	db.SetMaxOpenConns(1)
	applied, err := migrate.Up(ctx, db, migrations)
	if err != nil {
		return nil, 0, errors.Join(fmt.Errorf("migrate %s: %w", path, err), db.Close())
	}
	return db, applied, nil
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
