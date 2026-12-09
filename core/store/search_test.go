package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/harness/encoder"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/tokenizer"
)

func TestSearchFindsMessagesAsSearchtextIndexesThemAndFollowsEditsAndDeletes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var rowids []int64
		if err := s.Write(t.Context(), seedMessages(&rowids, makeMessage("alice", 1000, "Jumpa di kafé esok"),
			makeMessage("me", 2000, "Meeting at 3pm"), makeMessage("bob", 3000, "明天见"), makeMessage("bob", 4000, "你好世界"),
			makeMessage("bob", 5000, ""))); err != nil {
			t.Fatal(err)
		}
		kafe, meeting, tomorrow, hello := rowids[0], rowids[1], rowids[2], rowids[3]
		cases := []struct {
			when  func(*coredb.Queries) error
			finds map[string][]int64
		}{
			{nil, map[string][]int64{
				"kafe":     {kafe},
				"meet":     {meeting},
				"天":        {tomorrow},
				"明天":       {tomorrow},
				"明天见":      {tomorrow},
				"见明天":      nil,
				"世界 你好":    {hello},
				"esok 3pm": nil,
				"":         nil,
			}},
			{func(q *coredb.Queries) error {
				return q.EditMessage(context.Background(), coredb.EditMessageParams{Text: "Lunch at noon", EditedTs: 2500,
					Rowid: meeting})
			}, map[string][]int64{"meet": nil, "lunch": {meeting}}},
			{func(q *coredb.Queries) error {
				return q.DeleteMessage(context.Background(), kafe)
			}, map[string][]int64{"kafe": nil}},
		}
		for step, tc := range cases {
			if tc.when != nil {
				if err := s.Write(t.Context(), tc.when); err != nil {
					t.Fatalf("step %d: %v", step, err)
				}
			}
			for query, want := range tc.finds {
				if got, err := s.SearchMessages(t.Context(), query, 10); err != nil || !slices.Equal(got, want) {
					t.Errorf("step %d, search %q: got %v (%v), want %v", step, query, got, err, want)
				}
			}
		}
	})
}

// makeCall returns a call's part as the Matrix side writes it: from its caller, its text upstream's words for it.
func makeCall(sender string, sortTS int64, text string) coredb.InsertMessageParams {
	m := makeMessage(sender, sortTS, text)
	m.Kind = corev1.RowKind_ROW_KIND_CALL
	return m
}

// A call's text, upstream's words for it, is never indexed, so a search finds no call. Every change to its row
// leaves message_fts alone, so it is never told to delete a row it does not hold, which would corrupt the contentless
// table: no change encodes its text.
func TestSearchFindsNoCallAndItsRowNeverTouchesTheIndex(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var encoded int
		s := openSearchFixture(t, filepath.Join(t.TempDir(), "core.sqlite"),
			encoder.CopyMigrations(t, Migrations, searchNow), func(int64) { encoded++ })
		defer closeSearchFixture(t, s)
		var rowids []int64
		if err := s.Write(t.Context(), seedMessages(&rowids, makeCall("alice", 1000, "Incoming call"))); err != nil {
			t.Fatal(err)
		}
		call := rowids[0]
		steps := []struct {
			name  string
			write func(*coredb.Queries) error
		}{
			{"the call arrives", func(*coredb.Queries) error { return nil }},
			{"its text changes", func(q *coredb.Queries) error {
				return q.EditMessage(t.Context(), coredb.EditMessageParams{Text: "Incoming video call", Rowid: call})
			}},
			{"its text empties", func(q *coredb.Queries) error {
				return q.EditMessage(t.Context(), coredb.EditMessageParams{Rowid: call})
			}},
			{"its text comes back", func(q *coredb.Queries) error {
				return q.EditMessage(t.Context(), coredb.EditMessageParams{Text: "Incoming call", Rowid: call})
			}},
			{"it is deleted", func(q *coredb.Queries) error { return q.DeleteMessage(t.Context(), call) }},
		}
		for _, step := range steps {
			if err := s.Write(t.Context(), step.write); err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			if encoded != 0 {
				t.Errorf("%s: the index encoded the call's text %d times, want none", step.name, encoded)
			}
			if got, err := s.SearchMessages(t.Context(), "call", 10); err != nil || len(got) != 0 {
				t.Errorf("%s: search found %v (%v), want no call", step.name, got, err)
			}
		}
		if err := s.Write(t.Context(), insertMessages(&rowids, makeMessage("alice", 2000, "call me"))); err != nil {
			t.Fatal(err)
		}
		if got, err := s.SearchMessages(t.Context(), "call", 10); err != nil || !slices.Equal(got, rowids[1:]) ||
			encoded != 1 {
			t.Errorf("search found %v (%v) after %d encodes; want the message alone, encoded once", got, err, encoded)
		}
	})
}

// dumpIndex dumps everything message_fts's segments hold, as its shadow table stores them.
func dumpIndex(ctx context.Context, s *Store) (string, error) {
	var all strings.Builder
	err := s.file.Read(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, `SELECT block FROM message_fts_data`)
		if err != nil {
			return err
		}
		for rows.Next() {
			var block []byte
			if err := rows.Scan(&block); err != nil {
				return errors.Join(err, rows.Close())
			}
			all.Write(block)
		}
		return errors.Join(rows.Err(), rows.Close())
	})
	return all.String(), err
}

// oldTextChanges take a message's text away, given its rowid: a delete, a delete for everyone, which empties it, and
// an edit. The message's source id is m1.
var oldTextChanges = map[string]func(*coredb.Queries, int64) error{
	"deleted": func(q *coredb.Queries, rowid int64) error { return q.DeleteMessage(context.Background(), rowid) },
	"deleted for everyone": func(q *coredb.Queries, _ int64) error {
		return q.MarkPartDeleted(context.Background(), coredb.MarkPartDeletedParams{ChatID: seedChatID,
			SourceID: sql.NullString{String: "m1", Valid: true}})
	},
	"edited": func(q *coredb.Queries, rowid int64) error {
		return q.EditMessage(context.Background(), coredb.EditMessageParams{Text: "other words", Rowid: rowid})
	},
}

// A message deleted, emptied as a delete for everyone empties it, or edited leaves no copy of its old words in the
// index's segments, where a plain delete would keep them until a merge.
func TestAMessagesOldWordsLeaveTheSearchIndexFile(t *testing.T) {
	t.Parallel()
	for name, change := range oldTextChanges {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				said := makeMessage("alice", 1000, sink.Sentinel)
				said.SourceID = sql.NullString{String: "m1", Valid: true}
				var rowids []int64
				if err := s.Write(t.Context(), seedMessages(&rowids, said)); err != nil {
					t.Fatal(err)
				}
				if before, err := dumpIndex(t.Context(), s); err != nil {
					t.Fatal(err)
				} else if _, holds := sink.FindSentinel(before); !holds {
					t.Fatal("the index holds none of the message's words to begin with")
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error { return change(q, rowids[0]) }); err != nil {
					t.Fatal(err)
				}
				after, err := dumpIndex(t.Context(), s)
				if form, holds := sink.FindSentinel(after); err != nil || holds {
					t.Errorf("the index still holds the message's old words (%s), %v", form, err)
				}
			})
		})
	}
}

// A message's old text leaves core.sqlite's bytes once it is deleted, deleted for everyone or edited: each page that
// held it, the text's own and the search index's, is zeroed as it is freed (secure_delete), so the WAL takes zeroed
// pages alone, and the file once they are checkpointed into it. The text is longer than a page, so it spills onto
// overflow pages, which secure_delete=fast frees as they were. The file holds the text first, from a checkpoint, so
// the scan is seen to find it. What this leaves, Open says: the file until the checkpoint, and the WAL frames of every
// write to a page that held the text, of which this test's close and reopen left none.
func TestAMessagesOldTextLeavesTheFileAndItsWAL(t *testing.T) {
	t.Parallel()
	for name, change := range oldTextChanges {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				path := filepath.Join(t.TempDir(), "core.sqlite")
				s, err := Open(t.Context(), path)
				if err != nil {
					t.Fatal(err)
				}
				said := makeMessage("alice", 1000, strings.Repeat(sink.Sentinel+" ", 200))
				said.SourceID = sql.NullString{String: "m1", Valid: true}
				var rowids []int64
				// Closing checkpoints the WAL into the file, and removes it.
				if err := errors.Join(s.Write(t.Context(), seedMessages(&rowids, said)), s.Close()); err != nil {
					t.Fatal(err)
				}
				if _, held, err := sink.FindSentinelInFile(path); err != nil || !held {
					t.Fatalf("the file holds none of the message to begin with (%v)", err)
				}
				if s, err = Open(t.Context(), path); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error { return change(q, rowids[0]) }); err != nil {
					t.Fatal(err)
				}
				// Until a checkpoint the file keeps its pages as they were, and the WAL holds the pages that replace them.
				if form, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || held {
					t.Errorf("the WAL holds the old text (%s), %v", form, err)
				}
				if err := s.Close(); err != nil {
					t.Fatal(err)
				}
				if form, held, err := sink.FindSentinelInFile(path); err != nil || held {
					t.Errorf("after a checkpoint, the file holds the old text (%s), %v", form, err)
				}
			})
		})
	}
}

// indexCorpus is the text whose IndexText output the latest search migration names: each kind of run IndexText
// writes, Chinese of one, two and more characters, alone, between other text and beside it; text it leaves as it is,
// with diacritics, other scripts, emoji, punctuation and runs of white space; and none.
var indexCorpus = []string{
	"", "Meeting at 3pm", "Jumpa di kafé esok", "é combining", "  two  spaces\tand a tab\nand a line ",
	"明", "明天", "明天见", "你好世界", "明天meeting见", "kafé明天, 3pm。", "很好！👍", "𠀀𠀁 beyond the BMP",
	"こんにちは", "안녕하세요", "Привет", "https://example.com/明天?q=1",
}

// indexDigests are the lines a search migration names the index's words by, each with its digest's domain: what
// IndexText writes, and the tokens FTS5 makes of that.
var indexDigests = []struct {
	domain digest.Domain
	line   *regexp.Regexp
}{
	{digest.IndexText, regexp.MustCompile(`(?m)^-- IndexText digest: ([0-9a-f]+)$`)},
	{digest.IndexTokens, regexp.MustCompile(`(?m)^-- FTS5 tokens digest: ([0-9a-f]+)$`)},
}

// listTokens returns the tokens FTS5 makes of each of written with tokenizer.Tokenizer, in order: what fts5vocab
// lists of a scratch table that indexes them, in a scratch database in dir opened through core.sqlite's own driver, and
// so through the SQLite the store links.
func listTokens(ctx context.Context, dir string, written []string) (_ []any, err error) {
	db := sql.OpenDB(makeConnector(sqliteReader, filepath.Join(dir, "scratch.sqlite"), ""))
	defer func() { err = errors.Join(err, db.Close()) }()
	if _, err := db.ExecContext(ctx, fmt.Sprintf("CREATE VIRTUAL TABLE corpus USING fts5 (text, tokenize = '%s')",
		tokenizer.Tokenizer)); err != nil {
		return nil, err
	}
	for i, text := range written {
		if _, err := db.ExecContext(ctx, "INSERT INTO corpus (rowid, text) VALUES (?, ?)", i+1, text); err != nil {
			return nil, err
		}
	}
	if _, err := db.ExecContext(ctx, "CREATE VIRTUAL TABLE terms USING fts5vocab (corpus, instance)"); err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, "SELECT doc, term FROM terms ORDER BY doc, offset")
	if err != nil {
		return nil, err
	}
	each := make([][]string, len(written))
	for rows.Next() {
		var doc int
		var term string
		if err := rows.Scan(&doc, &term); err != nil {
			return nil, errors.Join(err, rows.Close())
		}
		each[doc-1] = append(each[doc-1], term)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, err
	}
	made := make([]any, len(each))
	for i, terms := range each {
		made[i] = append([]string{}, terms...) // a text with no tokens is an empty list
	}
	return made, nil
}

// A format migration requests its own numbered format and names both digests, starting with the format in 0007.
var searchFormatRequest = regexp.MustCompile(`(?im)^\s*UPDATE\s+search_rebuild\s+SET\s+desired\s*=\s*([0-9]+)`)

func TestSearchMigrationsNameTheWordsEveryRetainedFormatWrites(t *testing.T) {
	t.Parallel()
	migrations, err := database.ListFilesToMigrate(Migrations)
	if err != nil {
		t.Fatal(err)
	}
	var latest int64
	for _, migration := range migrations {
		body, err := Migrations.ReadFile(migration.Name)
		if err != nil {
			t.Fatal(err)
		}
		if migration.Version != 7 {
			request := searchFormatRequest.FindSubmatch(body)
			if request == nil {
				continue
			}
			if string(request[1]) != fmt.Sprint(migration.Version) {
				t.Errorf("%s requests format %s, want %d", migration.Name, request[1], migration.Version)
			}
		}
		latest = migration.Version
		t.Run(migration.Name, func(t *testing.T) {
			t.Parallel()
			assertSearchDigests(t, migration.Version, body)
		})
	}
	for _, text := range indexCorpus {
		encoded, err := tokenizer.IndexTextAs(latest, text)
		if err != nil || tokenizer.IndexText(text) != encoded {
			t.Fatalf("latest IndexText must use the format from migration %04d (%v)", latest, err)
		}
		plan, err := tokenizer.ParseQueryAs(latest, text)
		current := tokenizer.ParseQuery(text)
		if err != nil || plan.Match != current.Match || plan.Any != current.Any ||
			!slices.Equal(plan.Confirm, current.Confirm) {
			t.Fatalf("latest ParseQuery must use the format from migration %04d (%v)", latest, err)
		}
	}
}

// FTS5 must regenerate the original tokens for every retained format so 'delete' removes the exact postings.
func assertSearchDigests(t *testing.T, format int64, body []byte) {
	written := make([]string, len(indexCorpus))
	for i, text := range indexCorpus {
		encoded, err := tokenizer.IndexTextAs(format, text)
		if err != nil {
			t.Fatal(err)
		}
		written[i] = encoded
	}
	made, err := listTokens(t.Context(), t.TempDir(), written)
	if err != nil {
		t.Fatal(err)
	}
	want := map[digest.Domain]string{
		digest.IndexText:   digest.Sum(digest.IndexText, written),
		digest.IndexTokens: digest.Sum(digest.IndexTokens, made),
	}
	for _, d := range indexDigests {
		var named string
		if found := d.line.FindSubmatch(body); found != nil {
			named = string(found[1])
		}
		if named != want[d.domain] {
			t.Errorf("format %d names %s digest %q, got %s from SQLite and the frozen encoder", format, d.domain, named,
				want[d.domain])
		}
	}
}
