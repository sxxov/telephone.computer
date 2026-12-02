package database

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
	"io/fs"

	migratedb "telephone.computer/shared/database/gen"
	"telephone.computer/shared/digest"
)

//go:embed schema.sql
var schema string

// migration is one migration file: the record Up keeps of it, and its SQL.
type migration struct {
	migratedb.RecordMigrationParams
	body string
}

// Migrate applies the files of migrations, the .sql files at its root, that db has not applied yet: in name order, each in
// its own transaction with its record. It returns how many it applied. It applies nothing when db holds a migration the
// files lack (a binary older than its database), or when an applied file has changed. Each database's files are named
// and numbered from 0001 without a gap, which tools/lint/migrations checks when the code is built, so Migrate numbers
// them by their order.
func Migrate(ctx context.Context, db *sql.DB, migrations fs.FS) (int, error) {
	files, err := read(migrations)
	if err != nil {
		return 0, err
	}
	if _, err := db.ExecContext(ctx, schema); err != nil {
		return 0, fmt.Errorf("create schema_migrations: %w", err)
	}
	applied, err := migratedb.New(db).ListAppliedMigrations(ctx)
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

// ListFilesToMigrate returns the record Migrate keeps of each of migrations' .sql files: in name order, numbered from 1, with its
// digest. tools/lint/migrations holds each file's name to the version recorded here.
func ListFilesToMigrate(migrations fs.FS) ([]migratedb.RecordMigrationParams, error) {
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
func read(migrations fs.FS) ([]migration, error) {
	names, err := fs.Glob(migrations, "*.sql")
	if err != nil {
		return nil, err
	}
	files := make([]migration, len(names))
	for i, name := range names {
		body, err := fs.ReadFile(migrations, name)
		if err != nil {
			return nil, err
		}
		files[i] = migration{migratedb.RecordMigrationParams{Version: int64(i + 1), Name: name,
			Digest: digest.Sum(digest.Migration, string(body))}, string(body)}
	}
	return files, nil
}

func apply(ctx context.Context, db *sql.DB, f migration) error {
	return Write(ctx, db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, f.body); err != nil {
			return err
		}
		return migratedb.New(tx).RecordMigration(ctx, f.RecordMigrationParams)
	})
}
