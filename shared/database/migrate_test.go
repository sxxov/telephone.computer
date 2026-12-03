package database_test

import (
	"testing"
	"testing/fstest"

	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/templates"
)

func buildFiles(names ...string) fstest.MapFS {
	fsys := fstest.MapFS{}
	for i := 0; i < len(names); i += 2 {
		fsys[names[i]] = &fstest.MapFile{Data: []byte(names[i+1])}
	}
	return fsys
}

const baseline = "-- The baseline: no tables yet.\n"

// step is one Migrate over files: how many it applies, its error ("" for none), and the tables it leaves.
type step struct {
	files   fstest.MapFS
	applied int
	err     string
	tables  string
}

// userTables lists the tables a migration made, by name, apart from the runner's own.
const userTables = `SELECT coalesce(group_concat(name, ' '), '') FROM (SELECT name FROM sqlite_schema
	WHERE type = 'table' AND name != 'schema_migrations' ORDER BY name)`

var (
	applied = buildFiles("0001_baseline.sql", baseline, "0002_a.sql", "CREATE TABLE a (x TEXT);")
	refused = "differs from migration 0002 0002_a.sql as applied: add a migration instead of editing one"
)

var cases = map[string][]step{
	"applies each file once, in order": {
		{files: buildFiles("0001_baseline.sql", baseline, "0002_a.sql", "CREATE TABLE a (x TEXT);", "README.md", "not a migration"),
			applied: 2, tables: "a"},
		{files: applied, tables: "a"},
		{files: buildFiles("0001_baseline.sql", baseline, "0002_a.sql", "CREATE TABLE a (x TEXT);",
			"0003_b.sql", "CREATE TABLE b (y TEXT); INSERT INTO a VALUES ('kept');"), applied: 1, tables: "a b"},
	},
	"a failing file leaves no trace and stops the rest": {
		{files: buildFiles("0001_baseline.sql", baseline, "0002_bad.sql", "CREATE TABLE c (x TEXT); SELECT nope FROM nowhere;",
			"0003_later.sql", "CREATE TABLE d (x TEXT);"), applied: 1, err: "0002_bad.sql: no such table: nowhere"},
		{files: buildFiles("0001_baseline.sql", baseline, "0002_bad.sql", "CREATE TABLE c (x TEXT);",
			"0003_later.sql", "CREATE TABLE d (x TEXT);"), applied: 2, tables: "c d"},
	},
	"an edited file is refused": {
		{files: applied, applied: 2, tables: "a"},
		{files: buildFiles("0001_baseline.sql", baseline, "0002_a.sql", "CREATE TABLE a (x TEXT, y TEXT);"),
			err: "0002_a.sql " + refused, tables: "a"},
	},
	"a renamed file is refused": {
		{files: applied, applied: 2, tables: "a"},
		{files: buildFiles("0001_baseline.sql", baseline, "0002_b.sql", "CREATE TABLE a (x TEXT);"),
			err: "0002_b.sql " + refused, tables: "a"},
	},
	"an older binary is refused": {
		{files: applied, applied: 2, tables: "a"},
		{files: buildFiles("0001_baseline.sql", baseline),
			err: "the database has migration 0002 0002_a.sql, which this binary lacks", tables: "a"},
	},
}

func TestMigrate(t *testing.T) {
	t.Parallel()
	for name, steps := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := templates.Empty.Open(t)
			for i, s := range steps {
				n, err := database.Migrate(t.Context(), db, s.files)
				got := ""
				if err != nil {
					got = err.Error()
				}
				var tables string
				if err := db.QueryRow(userTables).Scan(&tables); err != nil {
					t.Fatal(err)
				}
				if n != s.applied || got != s.err || tables != s.tables {
					t.Errorf("step %d: Up = %d, %q, leaving tables %q; want %d, %q, leaving %q",
						i+1, n, got, tables, s.applied, s.err, s.tables)
				}
			}
		})
	}
}
