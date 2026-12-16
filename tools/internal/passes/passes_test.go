package passes_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"telephone.computer/tools/internal/passes"
)

// A recorded pass is found by its key alone; a record that is not a whole pass of that key is no pass.
func TestARecordedPassIsFoundByItsKey(t *testing.T) {
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	store := passes.Store{Dir: filepath.Join(t.TempDir(), "passes"), Now: func() time.Time { return now }}
	if _, ok := store.Find("abc"); ok {
		t.Fatal("an empty store found a pass")
	}
	if err := store.Record("abc", "check:x"); err != nil {
		t.Fatal(err)
	}
	pass, ok := store.Find("abc")
	if want := (passes.Pass{Key: "abc", Task: "check:x", Time: now}); !ok || pass != want {
		t.Errorf("Find = %+v, %v; want %+v", pass, ok, want)
	}
	if _, ok := store.Find("abd"); ok {
		t.Error("another key found abc's pass")
	}
	for name, text := range map[string]string{
		"half a record": `{"key":"abc","task":"che`,
		"another's key": `{"key":"xyz","task":"check:x"}`,
	} {
		if err := os.WriteFile(filepath.Join(store.Dir, "abc.pass"), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, ok := store.Find("abc"); ok {
			t.Errorf("%s was found as a pass", name)
		}
	}
}

// Pruning removes what is older than a week, keeps the rest, and reads the folder at most once a day.
func TestPruneRemovesWeekOldRecordsOnceADay(t *testing.T) {
	now := time.Now()
	store := passes.Store{Dir: filepath.Join(t.TempDir(), "passes"), Now: func() time.Time { return now }}
	for _, key := range []string{"old", "new"} {
		if err := store.Record(key, "check:x"); err != nil {
			t.Fatal(err)
		}
	}
	old := now.Add(-8 * 24 * time.Hour)
	if err := os.Chtimes(filepath.Join(store.Dir, "old.pass"), old, old); err != nil {
		t.Fatal(err)
	}
	if err := store.Prune(); err != nil {
		t.Fatal(err)
	}
	if _, ok := store.Find("old"); ok {
		t.Error("a week-old pass stayed")
	}
	if _, ok := store.Find("new"); !ok {
		t.Error("today's pass was pruned")
	}
	if err := store.Record("old", "check:x"); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filepath.Join(store.Dir, "old.pass"), old, old); err != nil {
		t.Fatal(err)
	}
	if err := store.Prune(); err != nil {
		t.Fatal(err)
	}
	if _, ok := store.Find("old"); !ok {
		t.Error("a second prune the same day read the folder again")
	}
}
