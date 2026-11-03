// Package store opens the server's data directory (RFC §7.2): control.db, a SQLite file per tenant under tenants/,
// and the volume marker. Open migrates every file before the server serves, and any failure fails the boot.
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
	"time"

	_ "modernc.org/sqlite" // registers the "sqlite" driver

	"telephone.computer/server/store/control"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/migrate"
)

const (
	// markerName is the volume marker's file name in the data directory.
	markerName = "volume-marker"
	// controlName is control.db's file name in the data directory.
	controlName = "control.db"
	// tenantsName is the directory of tenant files, each <uuid>.db.
	tenantsName = "tenants"
)

// Data is the opened data directory.
type Data struct {
	// Control is control.db, through its one connection: every write to the file is serialized here.
	Control *sql.DB
	// Tenants is how many tenant files the boot migrated, and Applied how many migrations it applied to them and to
	// control.db.
	Tenants, Applied int
	marker           string
}

// Open opens the data directory dir, which must exist: it writes the volume marker on the first boot, then opens and
// migrates control.db and migrates every tenant file, one after another. now is the boot time, for the marker.
func Open(ctx context.Context, dir string, now time.Time) (*Data, error) {
	d := &Data{marker: filepath.Join(dir, markerName)}
	if err := ensureMarker(d.marker, now); err != nil {
		return nil, err
	}
	var err error
	if d.Control, d.Applied, err = openFile(ctx, filepath.Join(dir, controlName), control.Migrations); err != nil { // OpenControl, counting what it applies
		return nil, err
	}
	if err := d.migrateTenants(ctx, filepath.Join(dir, tenantsName)); err != nil {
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

// Close closes control.db.
func (d *Data) Close() error { return d.Control.Close() }

// Marker returns the volume marker, read from the volume.
func (d *Data) Marker() ([]byte, error) { return os.ReadFile(d.marker) }

func (d *Data) migrateTenants(ctx context.Context, dir string) error {
	if err := os.Mkdir(dir, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	files, err := filepath.Glob(filepath.Join(dir, "*.db"))
	if err != nil {
		return err
	}
	for _, path := range files {
		db, applied, err := openFile(ctx, path, tenant.Migrations)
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
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"+
		"&_pragma=foreign_keys(1)&_pragma=synchronous(FULL)&_txlock=immediate")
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
	tmp := path + ".tmp"
	if err := writeSynced(tmp, content); err != nil {
		return fmt.Errorf("write the volume marker (is the volume mounted at %s?): %w", filepath.Dir(path), err)
	}
	return os.Rename(tmp, path)
}

func writeSynced(path, content string) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(content)
	if err == nil {
		err = f.Sync()
	}
	return errors.Join(err, f.Close())
}
