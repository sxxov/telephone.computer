package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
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
	return strings.NewReplacer("matchword", word, "message", word+"message", logtest.Sentinel, word+logtest.Sentinel).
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
		var inserted []int64
		if err := s.Write(t.Context(), inserting(&inserted, message("alice", 135_000, "matchword"))); err != nil {
			t.Fatal(err)
		}
		startSearchRebuild(t, s)
		assertSearchProgress(t, s, [5]int64{7, 8, 9, 128, 130})
		startSearchRebuild(t, s)
		assertSearchProgress(t, s, [5]int64{8, 9, 9, 0, 131})
		assertRebuildMatches(t, s, "eightword", "nineword", 10, inserted)
		startSearchRebuild(t, s)
		finishSearchRebuild(t, s)
		assertSearchProgress(t, s, [5]int64{8, 9, 9, 131, 131})
		assertRebuildMatches(t, s, "eightword", "nineword", 10, inserted)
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
		commit := current.NextCommit()
		startSearchRebuild(t, current)
		if calls != 2*128 {
			t.Fatalf("one step made %d encoder calls, want 128 prior and 128 replacement encodings", calls)
		}
		assertSearchProgress(t, current, [5]int64{7, 8, 8, 128, largeChat})
		select {
		case <-commit:
			t.Error("a representation-only commit woke observers")
		default:
		}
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

func TestSearchKeepsOrderedUniqueMatchesDuringRebuild(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		messages := numbered(130)
		messages[0].Text = "matchword sharedmatch 明天见"
		messages[128].Text = "matchword sharedmatch 明天 见"
		messages[129].Text = "matchword sharedmatch 明天见"
		rowids := seedPendingSearch(t, path, messages)
		before := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild), ignoreSearchEncoding)
		assertRebuildMatches(t, before, "matchword 明天见", "matchword 明天见", 3, []int64{rowids[129], rowids[0]})
		closeSearchFixture(t, before)

		var formats []int64
		s := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), func(format int64) {
			formats = append(formats, format)
		})
		defer closeSearchFixture(t, s)
		assertRebuildMatches(t, s, "matchword 明天见", "eightword 明天见", 3, []int64{rowids[129], rowids[0]})
		var inserted []int64
		if err := s.Write(t.Context(), inserting(&inserted, message("alice", messages[129].SortTs, messages[0].Text))); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(formats, []int64{8}) {
			t.Errorf("insert used formats %v, want [8]", formats)
		}
		assertRebuildMatches(t, s, "matchword 明天见", "eightword 明天见", 2, []int64{inserted[0], rowids[129]})
		assertRebuildMatches(t, s, "", "eightword 明天见", 3, inserted)
		assertRebuildMatches(t, s, "matchword 明天见", "", 3, []int64{rowids[129], rowids[0]})
		startSearchRebuild(t, s)
		all := []int64{inserted[0], rowids[129], rowids[0]}
		assertRebuildMatches(t, s, "matchword 明天见", "eightword 明天见", 3, all)
		assertRebuildMatches(t, s, "matchword 明天见", "eightword 明天见", 2, all[:2])
		assertRebuildMatches(t, s, "sharedmatch", "sharedmatch", 10, []int64{inserted[0], rowids[129], rowids[128], rowids[0]})
		finishSearchRebuild(t, s)
		assertRebuildMatches(t, s, "matchword 明天见", "eightword 明天见", 3, all)
		assertRebuildMatches(t, s, "matchword 明天见", "eightword 明天见", 2, all[:2])
	})
}

func TestSearchKeepsTiedRowsInOrderAcrossRebuildRanges(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		path := filepath.Join(t.TempDir(), "core.sqlite")
		messages := numbered(130)
		messages[0].Text = "matchword"
		rowids := seedPendingSearch(t, path, messages)
		before := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild), ignoreSearchEncoding)
		if err := before.Write(ctx, func(q *coredb.Queries) error {
			account, err := q.Account(ctx, coredb.AccountParams{Network: testNetwork, LoginID: "login"})
			if err != nil {
				return err
			}
			chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: "another-chat", AccountID: account, Capabilities: "{}"})
			if err != nil {
				return err
			}
			tied := messages[0]
			tied.ChatID = chat
			return inserting(&rowids, tied)(q)
		}); err != nil {
			t.Fatal(err)
		}
		want := []int64{rowids[0]}
		assertRebuildMatches(t, before, "matchword", "matchword", 1, want)
		closeSearchFixture(t, before)
		s := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), ignoreSearchEncoding)
		defer closeSearchFixture(t, s)
		startSearchRebuild(t, s)
		assertRebuildMatches(t, s, "matchword", "eightword", 1, want)
		finishSearchRebuild(t, s)
		assertRebuildMatches(t, s, "matchword", "eightword", 1, want)
	})
}

func assertRebuildMatches(t testing.TB, s *Store, source, target string, limit int64, want []int64) {
	var got []int64
	err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
		got, err = searchMessages(t.Context(), q, searchtext.ParseQuery(source), searchtext.ParseQuery(target), limit)
		return err
	})
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("search found %v (%v), want %v", got, err, want)
	}
}

func stepSearchRebuild(t testing.TB, s *Store) bool {
	done, err := s.RebuildStep(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return done
}

func startSearchRebuild(t testing.TB, s *Store) {
	if stepSearchRebuild(t, s) {
		t.Fatal("step completed the rebuild, want more work")
	}
}

func finishSearchRebuild(t testing.TB, s *Store) {
	if !stepSearchRebuild(t, s) {
		t.Fatal("step left more work, want rebuild complete")
	}
}

func TestRemovingTextDuringSearchRebuildScrubsItsPostingsAndFile(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		rows   []int
		remove func(*coredb.Queries, int64) error
	}{
		{"edit pending", []int{129}, oldTextChanges["edited"]},
		{"edit converted", []int{0}, oldTextChanges["edited"]},
		{"delete pending for everyone", []int{129}, textDeletes["deleted for everyone"]},
		{"delete converted for everyone", []int{0}, textDeletes["deleted for everyone"]},
		{"cascade both ranges", []int{0, 129}, textDeletes["its chat deleted"]},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				path := filepath.Join(t.TempDir(), "core.sqlite")
				messages := numbered(130)
				for i, index := range tc.rows {
					messages[index].Text = strings.Repeat(logtest.Sentinel+" ", 200)
					if i == 0 {
						messages[index].SourceID = sql.NullString{String: "m1", Valid: true}
					}
				}
				rowids := seedPendingSearch(t, path, messages)
				s := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), ignoreSearchEncoding)
				defer closeSearchFixture(t, s)
				startSearchRebuild(t, s)
				assertIndexedSentinel(t, s, true)
				if _, held, err := logtest.FileHolds(path); err != nil || !held {
					t.Fatalf("the file holds old text = %t before Erase, error %v", held, err)
				}
				if err := s.Erase(t.Context(), func(q *coredb.Queries) error { return tc.remove(q, rowids[tc.rows[0]]) }); err != nil {
					t.Fatal(err)
				}
				assertIndexedSentinel(t, s, false)
				assertRebuildMatches(t, s, logtest.Sentinel, fixtureWord(8)+logtest.Sentinel, 10, nil)
				for _, p := range []string{path, path + "-wal"} {
					if form, held, err := logtest.FileHolds(p); err != nil || held {
						t.Errorf("after Erase, %s holds old text = %t (%s), error %v", filepath.Base(p), held, form, err)
					}
				}
			})
		})
	}
}

func assertIndexedSentinel(t testing.TB, s *Store, want bool) {
	blocks, err := indexed(t.Context(), s)
	form, held := logtest.Holds(blocks)
	if err != nil || held != want {
		t.Fatalf("search segments hold the sentinel = %t (%s), want %t, error %v", held, form, want, err)
	}
}
