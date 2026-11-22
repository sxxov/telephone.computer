package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"testing/synctest"

	"github.com/mattn/go-sqlite3"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/searchtext"
)

func TestSearchSQLKeepsMigrationSevenEncoding(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	const text = "Selamat pagi 早安"
	const want = "Selamat pagi  早 安 早安"
	var legacy, versioned string
	err := s.file.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), `SELECT searchtext_index(?), searchtext_index_as(7, ?)`, text, text).
			Scan(&legacy, &versioned)
	})
	if err != nil || legacy != want || versioned != want {
		t.Fatalf("migration 7 encoding = %q and %q (%v), want %q", legacy, versioned, err, want)
	}
}

// searchFixtureMigrations copies the real schema through last and appends test-only format requests. Formats 8 and 9
// are fixtures, so a production file only uses format 7 until a migration deliberately changes it.
func searchFixtureMigrations(t testing.TB, last string, requests ...string) fstest.MapFS {
	migrations := fstest.MapFS{}
	names, err := fs.Glob(Migrations, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		if name <= last {
			body, err := Migrations.ReadFile(name)
			if err != nil {
				t.Fatal(err)
			}
			migrations[name] = &fstest.MapFile{Data: body}
		}
	}
	for i, request := range requests {
		migrations[[]string{"0012_fixture_search_8.sql", "0013_fixture_search_9.sql"}[i]] = &fstest.MapFile{Data: []byte(request)}
	}
	return migrations
}

const (
	searchBeforeRebuild = "0010_drop_account_self_id.sql"
	searchWithRebuild   = "0011_search_rebuild.sql"
	requestSearch8      = "UPDATE search_rebuild SET desired = 8;"
	requestSearch9      = "UPDATE search_rebuild SET desired = 9;"
)

func openSearchFixture(t testing.TB, path string, migrations fs.FS, encoded func(int64)) *Store {
	writer := &sqlite3.SQLiteDriver{ConnectHook: func(conn *sqlite3.SQLiteConn) error {
		if err := sqliteWriter.ConnectHook(conn); err != nil {
			return err
		}
		if err := conn.RegisterFunc("searchtext_index", func(text string) string {
			encoded(7)
			return searchtext.IndexText7(text)
		}, true); err != nil {
			return err
		}
		return conn.RegisterFunc("searchtext_index_as", func(format int64, text string) (string, error) {
			encoded(format)
			return fixtureSearchEncoding(format, text)
		}, true)
	}}
	s, err := openCoreFile(t.Context(), path, writer, func(c driver.Connector) driver.Connector { return c }, migrations)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func fixtureSearchEncoding(format int64, text string) (string, error) {
	word := fixtureWord(format)
	if word == "" {
		return searchtext.IndexTextAs(format, text)
	}
	return strings.NewReplacer("matchword", word, logtest.Sentinel, word+logtest.Sentinel).
		Replace(searchtext.IndexText7(text)), nil
}

// seedPendingSearch writes the original rows through the old triggers before installing the format request.
func seedPendingSearch(t testing.TB, path string, messages []coredb.InsertMessageParams) []int64 {
	previous := openSearchFixture(t, path, searchFixtureMigrations(t, searchBeforeRebuild), ignoreSearchEncoding)
	var rowids []int64
	if err := errors.Join(previous.Write(t.Context(), seeded(&rowids, messages...)), previous.Close()); err != nil {
		t.Fatal(err)
	}
	return rowids
}

func TestSearchMigrationQueuesANewerFormatBehindTheActiveRebuild(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		seedPendingSearch(t, path, numbered(130))
		s := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), ignoreSearchEncoding)
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		var formats []int64
		s = openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8, requestSearch9), func(format int64) {
			formats = append(formats, format)
		})
		defer closeSearchFixture(t, s)
		if len(formats) != 0 {
			t.Fatalf("chained migration used encoders for %v at open", formats)
		}
		assertSearchProgress(t, s, [5]int64{7, 8, 9, 0, 130})
	})
}

func fixtureWord(format int64) string {
	return map[int64]string{8: "eightword", 9: "nineword"}[format]
}

func ignoreSearchEncoding(int64) {}

func closeSearchFixture(t testing.TB, s *Store) {
	if err := s.Close(); err != nil {
		t.Error(err)
	}
}

func TestOpeningALargeSearchIndexSchedulesRebuildWithoutEncoding(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		previous := openSearchFixture(t, path, searchFixtureMigrations(t, searchBeforeRebuild), ignoreSearchEncoding)
		_, err := seedLargeChat(previous)
		if err := errors.Join(err, previous.Close()); err != nil {
			t.Fatal(err)
		}
		var calls int
		current := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), func(int64) {
			calls++
		})
		defer closeSearchFixture(t, current)
		if calls != 0 {
			t.Fatalf("opening the upgrade encoded %d messages, want 0", calls)
		}
		assertSearchProgress(t, current, [5]int64{7, 8, 8, 0, largeChat})
	})
}

func assertSearchProgress(t testing.TB, s *Store, want [5]int64) {
	var got [5]int64
	err := s.file.Read(context.Background(), func(tx *sql.Tx) error {
		return tx.QueryRow(`SELECT source, target, desired, cursor, high_water FROM search_rebuild`).
			Scan(&got[0], &got[1], &got[2], &got[3], &got[4])
	})
	if err != nil || got != want {
		t.Fatalf("search progress = %v (%v), want %v", got, err, want)
	}
}
