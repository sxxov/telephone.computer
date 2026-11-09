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
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	coredb "telephone.computer/core/store/gen"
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
