package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
)

// observeDraft runs ObserveDraft on the chat key names, as observeUpdates does.
func observeDraft(t testing.TB, s *Store, key string) <-chan observed[*corev1.ObserveDraftResponse] {
	return observeUpdates(t, func(ctx context.Context, send func(*corev1.ObserveDraftResponse) error) error {
		return s.ObserveDraft(ctx, &corev1.ObserveDraftRequest{ChatKey: key}, send)
	})
}

// A chat with no draft shows one empty row, so the composer always has the revision to count on from; a draft written
// shows as a change of that row, and one written empty goes back to the empty row. A chat the phone does not hold
// shows none.
func TestObserveDraftShowsTheChatsOneRowEmptyUntilADraftIsWritten(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChat); err != nil {
			t.Fatal(err)
		}
		if snapshot, err := receiveNext(observeDraft(t, s, "missing")); err != nil || !snapshot.GetSnapshot() ||
			len(snapshot.GetRows()) != 0 {
			t.Errorf("a missing chat: got %d rows (%v), want a snapshot of none", len(snapshot.GetRows()), err)
		}
		updates := observeDraft(t, s, seedKey)
		snapshot, err := receiveNext(updates)
		if err != nil || len(snapshot.GetRows()) != 1 || snapshot.GetRows()[0].GetKey() != seedKey ||
			snapshot.GetRows()[0].GetText() != "" || snapshot.GetRows()[0].GetRevision() != 0 {
			t.Fatalf("got %d rows (%v), want the chat's one empty row at revision 0", len(snapshot.GetRows()), err)
		}
		writes := []struct {
			name     string
			text     string
			revision uint64
		}{{"a draft", sink.Sentinel, 1}, {"an empty draft", "", 2}}
		for _, w := range writes {
			kept, err := s.SetDraft(t.Context(), &corev1.SetDraftRequest{ChatKey: seedKey, Text: w.text,
				ReplyToKey: "", Revision: w.revision})
			if err != nil || !kept {
				t.Fatalf("%s: kept %t (%v), want it kept", w.name, kept, err)
			}
			update, err := receiveNext(updates)
			if err != nil || len(update.GetRows()) != 1 {
				t.Fatalf("%s: the update holds %d rows (%v), want the chat's one", w.name, len(update.GetRows()), err)
			}
			want := w.revision
			if w.text == "" {
				want = 0
			}
			if row := update.GetRows()[0]; row.GetText() != w.text || row.GetRevision() != want {
				t.Errorf("%s: the row holds the text written %t at revision %d; want it at %d", w.name,
					row.GetText() == w.text, row.GetRevision(), want)
			}
		}
	})
}

// chatErases are the deletes that take a chat away for good, as the Matrix side and unlinking run them: a chat's
// delete, and its account's.
var chatErases = map[string]func(context.Context, *Store) error{
	"its chat deleted": func(ctx context.Context, s *Store) error {
		return s.Erase(ctx, func(q *coredb.Queries) error { return q.DeleteChat(ctx, seedChatID) })
	},
	"its account deleted": func(ctx context.Context, s *Store) error {
		return s.DeleteAccount(ctx, testNetwork, "account")
	},
}

// A chat's draft goes with the chat: once its delete, or its account's, returns, core.sqlite holds no draft row, and
// neither the file nor its WAL holds the draft's text. The text is longer than a page, so it spills onto overflow
// pages, which the scrub must reach too.
func TestAChatsEraseLeavesNoDraftRowAndNoneOfItsText(t *testing.T) {
	t.Parallel()
	for name, erase := range chatErases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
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
			if err := s.Write(t.Context(), seedChat); err != nil {
				t.Fatal(err)
			}
			if kept, err := s.SetDraft(t.Context(), &corev1.SetDraftRequest{ChatKey: seedKey,
				Text: strings.Repeat(sink.Sentinel+" ", 200), Revision: 1}); err != nil || !kept {
				t.Fatalf("the draft was kept %t (%v), want it kept", kept, err)
			}
			if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
				t.Fatalf("the WAL holds none of the draft to begin with (%v)", err)
			}
			if err := erase(t.Context(), s); err != nil {
				t.Fatal(err)
			}
			var drafts int
			if err := s.file.Read(t.Context(), func(tx *sql.Tx) error {
				return tx.QueryRow(`SELECT count(*) FROM draft`).Scan(&drafts)
			}); err != nil || drafts != 0 {
				t.Errorf("core.sqlite holds %d draft rows (%v), want none", drafts, err)
			}
			for _, p := range []string{path, path + "-wal"} {
				if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
					t.Errorf("once the erase returns, %s holds the draft (%s), %v", filepath.Base(p), form, err)
				}
			}
		})
	}
}
