package sqlitetest

import (
	"strings"
	"testing"
	"testing/fstest"
)

// seeded's one migration stores a random id, so two files hold the same id only when one migration made both.
var seeded = fstest.MapFS{"0001_baseline.sql": {Data: []byte(
	"CREATE TABLE seed (id TEXT NOT NULL); INSERT INTO seed SELECT hex(randomblob(16)); CREATE TABLE row (x TEXT);")}}

func TestEachOpenCopiesOneMigratedTemplate(t *testing.T) {
	t.Parallel()
	a, b := Open(t, seeded), Open(t, seeded)
	var idA, idB string
	if err := a.QueryRow(`SELECT id FROM seed`).Scan(&idA); err != nil {
		t.Fatal(err)
	}
	if err := b.QueryRow(`SELECT id FROM seed`).Scan(&idB); err != nil {
		t.Fatal(err)
	}
	if idA != idB {
		t.Errorf("seeds %s and %s: each Open migrated its own file", idA, idB)
	}
	if _, err := a.Exec(`INSERT INTO row VALUES ('a')`); err != nil {
		t.Fatal(err)
	}
	var rows int
	if err := b.QueryRow(`SELECT count(*) FROM row`).Scan(&rows); err != nil || rows != 0 {
		t.Errorf("the other copy holds %d rows (%v); want its own empty table", rows, err)
	}
}

func TestNilMigrationsOpenAnEmptyFile(t *testing.T) {
	t.Parallel()
	var tables int
	if err := Open(t, nil).QueryRow(`SELECT count(*) FROM sqlite_schema`).Scan(&tables); err != nil || tables != 0 {
		t.Errorf("an empty file has %d tables (%v)", tables, err)
	}
}

func TestAFailingMigrationFailsEveryOpenOfIt(t *testing.T) {
	t.Parallel()
	broken := fstest.MapFS{"0001_baseline.sql": {Data: []byte("CREATE TABLE")}}
	for range 2 {
		if _, err := template(broken); err == nil || !strings.Contains(err.Error(), "0001_baseline.sql") {
			t.Errorf("template = %v; want the migration's error", err)
		}
	}
}
