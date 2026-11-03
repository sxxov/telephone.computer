// Package migrate applies a database's numbered SQL files in order, once each, and records what it applied (RFC §8.2).
// The server runs it on control.db and on every tenant file at boot, and on each tenant file it creates; the core runs
// it on core.sqlite when it starts. Any failure fails the boot, before anything is served.
package migrate

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"io/fs"

	"telephone.computer/shared/digest"
	migratedb "telephone.computer/shared/migrate/gen"
)

//go:embed schema.sql
var schema string

// file is a migration: the record Up keeps of it, and its SQL.
type file struct {
	migratedb.RecordMigrationParams
	body string
}

// Up applies the files of migrations, the .sql files at its root, that db has not applied yet: in name order, each in
// its own transaction with its record. It returns how many it applied. It applies nothing when db holds a migration the
// files lack (a binary older than its database), or when an applied file has changed. Each database's files are named
// and numbered from 0001 without a gap, which tools/storecheck checks when the code is built, so Up numbers them by
// their order.
func Up(ctx context.Context, db *sql.DB, migrations fs.FS) (int, error) {
	files, err := read(migrations)
	if err != nil {
		return 0, err
	}
	if _, err := db.ExecContext(ctx, schema); err != nil {
		return 0, fmt.Errorf("create schema_migrations: %w", err)
	}
	applied, err := migratedb.New(db).AppliedMigrations(ctx)
	if err != nil {
		return 0, fmt.Errorf("read schema_migrations: %w", err)
	}
	if len(applied) > len(files) {
		return 0, fmt.Errorf("the database has migration %04d %s, which this binary lacks", applied[len(files)].Version,
			applied[len(files)].Name)
	}
	for i, a := range applied {
		if f := files[i]; migratedb.RecordMigrationParams(a) != f.RecordMigrationParams {
			return 0, fmt.Errorf("%s differs from migration %04d %s as applied: add a migration instead of editing one",
				f.Name, a.Version, a.Name)
		}
	}
	for n, f := range files[len(applied):] {
		if err := apply(ctx, db, f); err != nil {
			return n, fmt.Errorf("%s: %w", f.Name, err)
		}
	}
	return len(files) - len(applied), nil
}

// Files returns the record Up keeps of each of migrations' .sql files: in name order, numbered from 1, with its
// digest. tools/storecheck holds each file's name to the version recorded here.
func Files(migrations fs.FS) ([]migratedb.RecordMigrationParams, error) {
	files, err := read(migrations)
	if err != nil {
		return nil, err
	}
	records := make([]migratedb.RecordMigrationParams, len(files))
	for i, f := range files {
		records[i] = f.RecordMigrationParams
	}
	return records, nil
}

// read returns the migrations' .sql files in name order, numbered from 1.
func read(migrations fs.FS) ([]file, error) {
	names, err := fs.Glob(migrations, "*.sql")
	if err != nil {
		return nil, err
	}
	files := make([]file, len(names))
	for i, name := range names {
		body, err := fs.ReadFile(migrations, name)
		if err != nil {
			return nil, err
		}
		files[i] = file{migratedb.RecordMigrationParams{Version: int64(i + 1), Name: name,
			Digest: digest.Sum(digest.Migration, string(body))}, string(body)}
	}
	return files, nil
}

func apply(ctx context.Context, db *sql.DB, f file) (err error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if rollback := tx.Rollback(); err != nil && !errors.Is(rollback, sql.ErrTxDone) {
			err = errors.Join(err, rollback)
		}
	}()
	if _, err := tx.ExecContext(ctx, f.body); err != nil {
		return err
	}
	if err := migratedb.New(tx).RecordMigration(ctx, f.RecordMigrationParams); err != nil {
		return err
	}
	return tx.Commit()
}
