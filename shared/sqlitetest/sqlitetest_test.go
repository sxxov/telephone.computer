package sqlitetest

import (
	"database/sql"
	"strings"
	"testing"
	"testing/fstest"
)

// seeded's one migration stores a random id, so two files hold the same id only when one migration made both.
var seeded = fstest.MapFS{"0001_baseline.sql": {Data: []byte(
	"CREATE TABLE seed (id TEXT NOT NULL); INSERT INTO seed SELECT hex(randomblob(16)); CREATE TABLE row (x TEXT);")}}

func TestEachOpenCopiesOneMigratedTemplate(t *testing.T) {
	t.Parallel()
	a, b := Open(t, Mattn, seeded), Open(t, Mattn, seeded)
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

// vacuuming opens a file as a product with another pragma would. Its auto_vacuum takes effect only on a file with no
// table yet, so a copy holds it only when the template was made by this opener.
func vacuuming(path string) (*sql.DB, error) {
	return sql.Open("sqlite3", "file:"+path+"?_auto_vacuum=full")
}

// Each opener opens copies of a template it migrated itself.
func TestEachOpenerOpensCopiesOfItsOwnTemplate(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		open       func(path string) (*sql.DB, error)
		autoVacuum int
	}{
		"mattn's defaults":   {Mattn, 0},
		"full auto-vacuum":   {vacuuming, 1},
		"mattn's, once more": {Mattn, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var mode int
			if err := Open(t, tc.open, seeded).QueryRow(`PRAGMA auto_vacuum`).Scan(&mode); err != nil || mode != tc.autoVacuum {
				t.Errorf("auto_vacuum %d (%v); want %d", mode, err, tc.autoVacuum)
			}
		})
	}
}

func TestNilMigrationsOpenAnEmptyFile(t *testing.T) {
	t.Parallel()
	var tables int
	if err := Open(t, Mattn, nil).QueryRow(`SELECT count(*) FROM sqlite_schema`).Scan(&tables); err != nil || tables != 0 {
		t.Errorf("an empty file has %d tables (%v)", tables, err)
	}
}

func TestAFailingMigrationFailsEveryOpenOfIt(t *testing.T) {
	t.Parallel()
	broken := fstest.MapFS{"0001_baseline.sql": {Data: []byte("CREATE TABLE")}}
	for range 2 {
		if _, err := template(Mattn, broken); err == nil || !strings.Contains(err.Error(), "0001_baseline.sql") {
			t.Errorf("template = %v; want the migration's error", err)
		}
	}
}
