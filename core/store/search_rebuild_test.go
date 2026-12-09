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
	"testing/synctest"

	"github.com/mattn/go-sqlite3"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/encoder"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/tokenizer"
	"telephone.computer/shared/tokenizer/rebuild"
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

// A file from before the search rebuild is migrated through searchBeforeRebuild. The rebuild itself runs today's
// queries, which name the columns added since, so its fixtures copy every migration (afterEveryMigration).
const (
	searchBeforeRebuild = "0010_drop_account_self_id.sql"
	afterEveryMigration = "9"
)

func openSearchFixture(t testing.TB, path string, migrations fs.FS, encoded func(int64)) *Store {
	writer := &sqlite3.SQLiteDriver{ConnectHook: func(conn *sqlite3.SQLiteConn) error {
		if err := sqliteWriter.ConnectHook(conn); err != nil {
			return err
		}
		if err := conn.RegisterFunc("searchtext_index", func(text string) string {
			encoded(7)
			return tokenizer.IndexText7(text)
		}, true); err != nil {
			return err
		}
		return conn.RegisterFunc("searchtext_index_as", func(format int64, text string) (string, error) {
			encoded(format)
			return encoder.IndexTextAs(format, text)
		}, true)
	}}
	s, err := openCoreFile(t.Context(), path, writer, func(c driver.Connector) driver.Connector { return c }, migrations)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// seedPendingSearch writes the original rows through the old triggers before installing the format request. It writes
// each row's columns as the schema before the rebuild holds them, since today's InsertMessage names columns added
// since.
func seedPendingSearch(t testing.TB, path string, messages []coredb.InsertMessageParams) []int64 {
	previous := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, searchBeforeRebuild),
		encoder.IgnoreFormat)
	rowids := make([]int64, len(messages))
	err := previous.Write(t.Context(), seedChat)
	if err == nil {
		err = previous.file.Write(t.Context(), func(tx *sql.Tx) error {
			for i, m := range messages {
				if err := tx.QueryRowContext(t.Context(), `INSERT INTO message
  (chat_id, source_id, part, sort_ts, seq, sender, from_me, text, media_json, status)
SELECT c.id, ?, ?, ?, c.last_seq + 1, ?, ?, ?, ?, ? FROM chat AS c WHERE c.id = ? RETURNING rowid`,
					m.SourceID, m.Part, m.SortTs, m.Sender, m.FromMe, m.Text, m.MediaJson, m.Status, m.ChatID,
				).Scan(&rowids[i]); err != nil {
					return err
				}
			}
			return nil
		})
	}
	if err := errors.Join(err, previous.Close()); err != nil {
		t.Fatal(err)
	}
	return rowids
}

func TestSearchMigrationQueuesANewerFormatBehindTheActiveRebuild(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		seedPendingSearch(t, path, makeNumbered(130))
		s := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8), encoder.IgnoreFormat)
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		var formats []int64
		s = openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8, 9), func(format int64) {
			formats = append(formats, format)
		})
		defer closeSearchFixture(t, s)
		if len(formats) != 0 {
			t.Fatalf("chained migration used encoders for %v at open", formats)
		}
		assertSearchProgress(t, s, [5]int64{7, 8, 9, 0, 130})
		var inserted []int64
		if err := s.Write(t.Context(), insertMessages(&inserted, makeMessage("alice", 135_000, "matchword"))); err != nil {
			t.Fatal(err)
		}
		startSearchRebuild(t, s)
		assertSearchProgress(t, s, [5]int64{7, 8, 9, rebuild.Batch, 130})
		startSearchRebuild(t, s)
		assertSearchProgress(t, s, [5]int64{8, 9, 9, 0, 131})
		assertRebuildMatches(t, s, "eightword", "nineword", 10, inserted)
		startSearchRebuild(t, s)
		finishSearchRebuild(t, s)
		assertSearchProgress(t, s, [5]int64{8, 9, 9, 131, 131})
		assertRebuildMatches(t, s, "eightword", "nineword", 10, inserted)
	})
}

func closeSearchFixture(t testing.TB, s *Store) {
	if err := s.Close(); err != nil {
		t.Error(err)
	}
}

func TestOpeningALargeSearchIndexSchedulesRebuildWithoutEncoding(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		seedPendingSearch(t, path, makeLargeChat())
		var calls int
		current := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8), func(int64) {
			calls++
		})
		defer closeSearchFixture(t, current)
		if calls != 0 {
			t.Fatalf("opening the upgrade encoded %d messages, want 0", calls)
		}
		assertSearchProgress(t, current, [5]int64{7, 8, 8, 0, largeChat})
		commit := current.WaitNextCommit()
		startSearchRebuild(t, current)
		if calls != 2*rebuild.Batch {
			t.Fatalf("one step made %d encoder calls, want 128 prior and 128 replacement encodings", calls)
		}
		assertSearchProgress(t, current, [5]int64{7, 8, 8, rebuild.Batch, largeChat})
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
		messages := makeNumbered(130)
		messages[0].Text = "matchword sharedmatch 明天见"
		messages[rebuild.Batch].Text = "matchword sharedmatch 明天 见"
		messages[129].Text = "matchword sharedmatch 明天见"
		rowids := seedPendingSearch(t, path, messages)
		before := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration), encoder.IgnoreFormat)
		assertRebuildMatches(t, before, "matchword 明天见", "matchword 明天见", 3, []int64{rowids[129], rowids[0]})
		closeSearchFixture(t, before)

		var formats []int64
		s := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8), func(format int64) {
			formats = append(formats, format)
		})
		defer closeSearchFixture(t, s)
		assertRebuildMatches(t, s, "matchword 明天见", "eightword 明天见", 3, []int64{rowids[129], rowids[0]})
		var inserted []int64
		if err := s.Write(t.Context(),
			insertMessages(&inserted, makeMessage("alice", messages[129].SortTs, messages[0].Text))); err != nil {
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
		assertRebuildMatches(t, s, "sharedmatch", "sharedmatch", 10,
			[]int64{inserted[0], rowids[129], rowids[rebuild.Batch], rowids[0]})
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
		messages := makeNumbered(130)
		messages[0].Text = "matchword"
		rowids := seedPendingSearch(t, path, messages)
		before := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration), encoder.IgnoreFormat)
		if err := before.Write(ctx, func(q *coredb.Queries) error {
			account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: testNetwork, LoginID: "account"})
			if err != nil {
				return err
			}
			chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: "another-chat", AccountID: account, Capabilities: "{}"})
			if err != nil {
				return err
			}
			tied := messages[0]
			tied.ChatID = chat
			return insertMessages(&rowids, tied)(q)
		}); err != nil {
			t.Fatal(err)
		}
		want := []int64{rowids[0]}
		assertRebuildMatches(t, before, "matchword", "matchword", 1, want)
		closeSearchFixture(t, before)
		s := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8), encoder.IgnoreFormat)
		defer closeSearchFixture(t, s)
		startSearchRebuild(t, s)
		assertRebuildMatches(t, s, "matchword", "eightword", 1, want)
		finishSearchRebuild(t, s)
		assertRebuildMatches(t, s, "matchword", "eightword", 1, want)
	})
}

// The rebuild moves the rows message_fts holds and no other: a call in its range, never indexed, is neither deleted
// from the old format, which would corrupt the contentless table, nor indexed in the new one.
func TestSearchRebuildPassesOverACall(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		before := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration), encoder.IgnoreFormat)
		var rowids []int64
		if err := before.Write(t.Context(), seedMessages(&rowids, makeMessage("alice", 1000, "matchword lunch"),
			setKind(makeMessage("alice", 2000, "matchword call"), corev1.RowKind_ROW_KIND_CALL))); err != nil {
			t.Fatal(err)
		}
		closeSearchFixture(t, before)
		var encoded []int64
		s := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8), func(format int64) {
			encoded = append(encoded, format)
		})
		defer closeSearchFixture(t, s)
		finishSearchRebuild(t, s)
		if !slices.Equal(encoded, []int64{7, 8}) {
			t.Errorf("the rebuild encoded in formats %v, want the message's old postings and its new", encoded)
		}
		assertRebuildMatches(t, s, "matchword", "eightword", 10, rowids[:1])
	})
}

func assertRebuildMatches(t testing.TB, s *Store, source, target string, limit int64, want []int64) {
	var got []int64
	err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
		got, err = searchByPlans(t.Context(), q, tokenizer.ParseQuery(source), tokenizer.ParseQuery(target), limit)
		return err
	})
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("search found %v (%v), want %v", got, err, want)
	}
}

func advanceSearchRebuild(t testing.TB, s *Store) bool {
	done, err := s.RebuildSearchStep(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return done
}

func startSearchRebuild(t testing.TB, s *Store) {
	if advanceSearchRebuild(t, s) {
		t.Fatal("step completed the rebuild, want more work")
	}
}

func finishSearchRebuild(t testing.TB, s *Store) {
	if !advanceSearchRebuild(t, s) {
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
				messages := makeNumbered(130)
				for i, index := range tc.rows {
					messages[index].Text = strings.Repeat(sink.Sentinel+" ", 200)
					if i == 0 {
						messages[index].SourceID = sql.NullString{String: "m1", Valid: true}
					}
				}
				rowids := seedPendingSearch(t, path, messages)
				s := openSearchFixture(t, path, encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8), encoder.IgnoreFormat)
				defer closeSearchFixture(t, s)
				startSearchRebuild(t, s)
				assertIndexedSentinel(t, s, true)
				if _, held, err := sink.FindSentinelInFile(path); err != nil || !held {
					t.Fatalf("the file holds old text = %t before Erase, error %v", held, err)
				}
				if err := s.Erase(t.Context(),
					func(q *coredb.Queries) error { return tc.remove(q, rowids[tc.rows[0]]) }); err != nil {
					t.Fatal(err)
				}
				assertIndexedSentinel(t, s, false)
				assertRebuildMatches(t, s, sink.Sentinel, encoder.SpellWord(8)+sink.Sentinel, 10, nil)
				for _, p := range []string{path, path + "-wal"} {
					if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
						t.Errorf("after Erase, %s holds old text = %t (%s), error %v", filepath.Base(p), held, form, err)
					}
				}
			})
		})
	}
}

func assertIndexedSentinel(t testing.TB, s *Store, want bool) {
	blocks, err := dumpIndex(t.Context(), s)
	form, held := sink.FindSentinel(blocks)
	if err != nil || held != want {
		t.Fatalf("search segments hold the sentinel = %t (%s), want %t, error %v", held, form, want, err)
	}
}
