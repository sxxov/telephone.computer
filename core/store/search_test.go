package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/searchtext"
)

// search finds the messages a typed query matches as searchtext plans it, newest first. A plan with nothing to match
// matches nothing.
func search(s *Store, query string) ([]int64, error) {
	plan := searchtext.ParseQuery(query)
	if plan.Match == "" {
		return nil, nil
	}
	confirm, err := json.Marshal(plan.Confirm)
	if err != nil {
		return nil, err
	}
	var found []int64
	err = s.Read(context.Background(), func(q *coredb.Queries) (err error) {
		found, err = q.SearchMessages(context.Background(), coredb.SearchMessagesParams{Match: plan.Match,
			Confirm: string(confirm), Limit: 10})
		return err
	})
	return found, err
}

func TestSearchFindsMessagesAsSearchtextIndexesThemAndFollowsEditsAndDeletes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var rowids []int64
		if err := s.Write(t.Context(), seeded(&rowids, message("alice", 1000, "Jumpa di kafé esok"),
			message("me", 2000, "Meeting at 3pm"), message("bob", 3000, "明天见"), message("bob", 4000, "你好世界"),
			message("bob", 5000, ""))); err != nil {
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
				if got, err := search(s, query); err != nil || !slices.Equal(got, want) {
					t.Errorf("step %d, search %q: got %v (%v), want %v", step, query, got, err, want)
				}
			}
		}
	})
}

// indexed is everything message_fts's segments hold, as its shadow table stores them.
func indexed(ctx context.Context, s *Store) (string, error) {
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
		return q.DeletePart(context.Background(), coredb.DeletePartParams{ChatID: seedChatID,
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
				said := message("alice", 1000, logtest.Sentinel)
				said.SourceID = sql.NullString{String: "m1", Valid: true}
				var rowids []int64
				if err := s.Write(t.Context(), seeded(&rowids, said)); err != nil {
					t.Fatal(err)
				}
				if before, err := indexed(t.Context(), s); err != nil {
					t.Fatal(err)
				} else if _, holds := logtest.Holds(before); !holds {
					t.Fatal("the index holds none of the message's words to begin with")
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error { return change(q, rowids[0]) }); err != nil {
					t.Fatal(err)
				}
				after, err := indexed(t.Context(), s)
				if form, holds := logtest.Holds(after); err != nil || holds {
					t.Errorf("the index still holds the message's old words (%s), %v", form, err)
				}
			})
		})
	}
}

// holds reports whether the file at path holds the sentinel, in any form logtest finds; a file that is not there
// holds nothing.
func holds(path string) (string, bool, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", false, nil
	} else if err != nil {
		return "", false, err
	}
	form, held := logtest.Holds(string(b))
	return form, held, nil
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
				said := message("alice", 1000, strings.Repeat(logtest.Sentinel+" ", 200))
				said.SourceID = sql.NullString{String: "m1", Valid: true}
				var rowids []int64
				// Closing checkpoints the WAL into the file, and removes it.
				if err := errors.Join(s.Write(t.Context(), seeded(&rowids, said)), s.Close()); err != nil {
					t.Fatal(err)
				}
				if _, held, err := holds(path); err != nil || !held {
					t.Fatalf("the file holds none of the message to begin with (%v)", err)
				}
				if s, err = Open(t.Context(), path); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error { return change(q, rowids[0]) }); err != nil {
					t.Fatal(err)
				}
				// Until a checkpoint the file keeps its pages as they were, and the WAL holds the pages that replace them.
				if form, held, err := holds(path + "-wal"); err != nil || held {
					t.Errorf("the WAL holds the old text (%s), %v", form, err)
				}
				if err := s.Close(); err != nil {
					t.Fatal(err)
				}
				if form, held, err := holds(path); err != nil || held {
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

// tokens are the tokens FTS5 makes of each of written with searchtext.Tokenizer, in order: what fts5vocab lists of a
// scratch table that indexes them, in a scratch database in dir opened through core.sqlite's own driver, and so
// through the SQLite the store links.
func tokens(ctx context.Context, dir string, written []string) (_ []any, err error) {
	db := open(filepath.Join(dir, "scratch.sqlite"), "")
	defer func() { err = errors.Join(err, db.Close()) }()
	if _, err := db.ExecContext(ctx, fmt.Sprintf("CREATE VIRTUAL TABLE corpus USING fts5 (text, tokenize = '%s')",
		searchtext.Tokenizer)); err != nil {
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

// message_fts's triggers give FTS5's 'delete' command the words a row was indexed with, which they make again from its
// text: if those words changed, a delete would leave the indexed ones behind or corrupt the index. IndexText makes
// them, and then FTS5's tokenizer, which comes with SQLite, so a go-sqlite3 bump could change them as well. So the
// latest migration that makes message_fts names, by their digests, what IndexText writes for indexCorpus and the tokens
// FTS5 makes of that, and a change to either fails here until a new migration makes the index anew and names the new
// ones.
func TestTheLatestSearchMigrationNamesTheWordsTheIndexMakesOfText(t *testing.T) {
	t.Parallel()
	written := make([]string, len(indexCorpus))
	for i, text := range indexCorpus {
		written[i] = searchtext.IndexText(text)
	}
	made, err := tokens(t.Context(), t.TempDir(), written)
	if err != nil {
		t.Fatal(err)
	}
	want := map[digest.Domain]string{
		digest.IndexText:   digest.Sum(digest.IndexText, written),
		digest.IndexTokens: digest.Sum(digest.IndexTokens, made),
	}
	names, err := fs.Glob(Migrations, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	var latest, body string
	for _, name := range names {
		b, err := fs.ReadFile(Migrations, name)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(b), "CREATE VIRTUAL TABLE message_fts ") {
			latest, body = name, string(b)
		}
	}
	for _, d := range indexDigests {
		var named string
		if found := d.line.FindStringSubmatch(body); found != nil {
			named = found[1]
		}
		if named != want[d.domain] {
			t.Errorf("%s, the latest migration that makes message_fts, names the %s digest %q, and it is now %s: add a "+
				"migration that makes the index anew, as it names them", latest, d.domain, named, want[d.domain])
		}
	}
}

// The migration names the tokenizer in SQL, so it is checked against the one the index text is written for.
func TestMessageSearchUsesTheSearchtextTokenizer(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		var ddl string
		if err := s.file.Read(t.Context(), func(tx *sql.Tx) error {
			return tx.QueryRow(`SELECT sql FROM sqlite_schema WHERE name = 'message_fts'`).Scan(&ddl)
		}); err != nil {
			t.Fatal(err)
		}
		if want := fmt.Sprintf("tokenize = '%s'", searchtext.Tokenizer); !strings.Contains(ddl, want) {
			t.Errorf("message_fts is %s, want it to say %s", ddl, want)
		}
	})
}
