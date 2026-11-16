package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logtest"
)

// textDeletes take a message's text away for good, given its rowid: a delete, a delete for everyone, which empties it,
// and its chat's delete. The message's source id is m1.
var textDeletes = map[string]func(*coredb.Queries, int64) error{
	"deleted": func(q *coredb.Queries, rowid int64) error { return q.DeleteMessage(context.Background(), rowid) },
	"deleted for everyone": func(q *coredb.Queries, _ int64) error {
		return q.DeletePart(context.Background(), coredb.DeletePartParams{ChatID: seedChatID,
			SourceID: sql.NullString{String: "m1", Valid: true}})
	},
	"its chat deleted": func(q *coredb.Queries, _ int64) error { return q.DeleteChat(context.Background(), seedChatID) },
}

// A deleted message's text leaves core.sqlite's bytes and its WAL's by the time Erase returns, with the file open
// throughout, as the core keeps it. secure_delete zeroes the pages that held the text, its own and the search index's,
// and Erase truncates the WAL, whose frames of the write that put the text there would otherwise keep it until SQLite
// wrote over them. The text is longer than a page, so it spills onto overflow pages. The WAL holds the text first, so
// the scan is seen to find it.
func TestADeletedMessagesTextLeavesTheFileAndItsWALAsEraseReturns(t *testing.T) {
	t.Parallel()
	for name, remove := range textDeletes {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				path := filepath.Join(t.TempDir(), "core.sqlite")
				s, err := Open(t.Context(), path)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := s.Close(); err != nil {
						t.Error(err)
					}
				})
				said := message("alice", 1000, strings.Repeat(logtest.Sentinel+" ", 200))
				said.SourceID = sql.NullString{String: "m1", Valid: true}
				var rowids []int64
				if err := s.Write(t.Context(), seeded(&rowids, said)); err != nil {
					t.Fatal(err)
				}
				if _, held, err := logtest.FileHolds(path + "-wal"); err != nil || !held {
					t.Fatalf("the WAL holds none of the message to begin with (%v)", err)
				}
				if err := s.Erase(t.Context(), func(q *coredb.Queries) error { return remove(q, rowids[0]) }); err != nil {
					t.Fatal(err)
				}
				for _, p := range []string{path, path + "-wal"} {
					if form, held, err := logtest.FileHolds(p); err != nil || held {
						t.Errorf("once Erase returns, %s holds the text (%s), %v", filepath.Base(p), form, err)
					}
				}
			})
		})
	}
}
