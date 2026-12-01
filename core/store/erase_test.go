package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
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
// the scan is seen to find it. The chat is on show, as it is when a delete arrives: its observed query, which reads
// between commits, holds no read the checkpoint waits for, and takes the delete once Erase returns.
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
				said := makeMessage("alice", 1000, strings.Repeat(sink.Sentinel+" ", 200))
				said.SourceID = sql.NullString{String: "m1", Valid: true}
				var rowids []int64
				if err := s.Write(t.Context(), seedMessages(&rowids, said)); err != nil {
					t.Fatal(err)
				}
				if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
					t.Fatalf("the WAL holds none of the message to begin with (%v)", err)
				}
				updates := observe(t, s, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10})
				if _, err := receiveNext(updates); err != nil {
					t.Fatal(err)
				}
				if err := s.Erase(t.Context(), func(q *coredb.Queries) error { return remove(q, rowids[0]) }); err != nil {
					t.Fatal(err)
				}
				select {
				case <-updates:
				case <-time.After(5 * time.Second):
					t.Error("the chat on show took nothing of the delete within 5 s")
				}
				for _, p := range []string{path, path + "-wal"} {
					if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
						t.Errorf("once Erase returns, %s holds the text (%s), %v", filepath.Base(p), form, err)
					}
				}
			})
		})
	}
}

// A passive checkpoint leaves the old frames on disk until the writer resets the WAL on its next write.
func TestReusingTheWALDropsDeletedText(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "core.sqlite")
	s, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})

	var rowids []int64
	if err := s.Write(ctx, seedMessages(&rowids, makeMessage("alice", 1000, sink.Sentinel))); err != nil {
		t.Fatal(err)
	}
	if err := s.Write(ctx, func(q *coredb.Queries) error { return q.DeleteMessage(ctx, rowids[0]) }); err != nil {
		t.Fatal(err)
	}

	db, err := templates.OpenMattn(ctx, formatSQLiteURI(path, "mode=rw"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	var busy, frames, copied int
	if err := db.QueryRowContext(ctx, "PRAGMA wal_checkpoint(PASSIVE)").Scan(&busy, &frames, &copied); err != nil {
		t.Fatal(err)
	}
	if busy != 0 || copied != frames {
		t.Fatalf("passive checkpoint reported busy=%d and copied %d of %d frames", busy, copied, frames)
	}
	wal := path + "-wal"
	if _, held, err := sink.FindSentinelInFile(wal); err != nil || !held {
		t.Fatalf("the WAL holds none of the message after the passive checkpoint (%v)", err)
	}
	if err := s.Write(ctx, writePeople(coredb.SetPersonParams{Network: testNetwork, ID: "dave"})); err != nil {
		t.Fatal(err)
	}
	if form, held, err := sink.FindSentinelInFile(wal); err != nil || held {
		t.Errorf("after the writer reused the WAL, it holds the deleted message: %t (%s), error: %v", held, form, err)
	}
}
