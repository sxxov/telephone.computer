//go:build unix

package store

import (
	"context"
	"path/filepath"
	"testing"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/killer"
)

// A write that returned has committed: the process dying at once, with no Close, loses nothing. It runs on the real
// clock, as Killed does.
func TestAWriteThatReturnedSurvivesKillMinus9(t *testing.T) {
	t.Parallel()
	path := filepath.Join(killer.MakeParentDir(t), "core.sqlite")
	killer.Crash(t, path, func(t testing.TB, path string) {
		s, err := Open(context.Background(), path)
		if err != nil {
			t.Fatal(err)
		}
		var rowids []int64
		if err := s.Write(context.Background(), seedMessages(&rowids, makeMessage("alice", 1000, "kept"))); err != nil {
			t.Fatal(err)
		}
	})
	s, err := Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	var texts []string
	if err := s.Read(t.Context(), func(q *coredb.Queries) error {
		rows, err := q.ListTimelineAtOrBefore(context.Background(), coredb.ListTimelineAtOrBeforeParams{
			ChatKey: seedKey, SortTs: newest.SortTs, Seq: newest.Seq, Limit: 10})
		for _, row := range rows {
			texts = append(texts, row.Text)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if len(texts) != 1 || texts[0] != "kept" {
		t.Errorf("after kill -9 the chat holds %q, want the one committed message", texts)
	}
}
