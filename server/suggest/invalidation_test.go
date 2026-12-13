package suggest_test

import (
	"context"
	"database/sql"
	"errors"
	"maps"
	"os"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
)

// begin counts c in flight in f, as a change's control transaction before its tenant one does.
func begin(t *testing.T, f *database.File, c suggest.Invalidation) suggest.InvalidationInFlight {
	var inv suggest.InvalidationInFlight
	writeControl(t, f, func(tx *sql.Tx) (err error) {
		inv, err = suggest.BeginInvalidation(t.Context(), tx, c)
		return err
	})
	return inv
}

// invalidate runs a whole invalidation of c in f, with no tenant change between: Begin, then Finish.
func invalidate(t *testing.T, f *database.File, c suggest.Invalidation) {
	if _, err := suggest.FinishInvalidation(t.Context(), f, begin(t, f, c), suggest.Superseded); err != nil {
		t.Fatal(err)
	}
}

// readEpochs reads, as a search of family for k's target granted ana's and bob's chats would, the epochs a write is
// conditional on.
func readEpochs(t *testing.T, f *database.File, k suggest.Key) suggest.Epochs {
	var epochs suggest.Epochs
	if err := f.Read(t.Context(), func(tx *sql.Tx) (err error) {
		epochs, err = suggest.ReadEpochs(t.Context(), tx, k.Target,
			map[string][]string{anas.Owner: {anas.Key}, bobs.Owner: {bobs.Key}})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return epochs
}

// put writes e to f, reporting whether it wrote.
func put(t *testing.T, f *database.File, e suggest.Entry) bool {
	var wrote bool
	writeControl(t, f, func(tx *sql.Tx) (err error) {
		wrote, err = suggest.Put(t.Context(), tx, member, e, time.UnixMilli(10))
		return err
	})
	return wrote
}

// countRows counts f's cache rows, valid or not.
func countRows(t *testing.T, f *database.File) int {
	var n int
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM suggestion_cache").Scan(&n)
	}); err != nil {
		t.Fatal(err)
	}
	return n
}

// readWALBytes is the size of f's WAL: 0 once a checkpoint has truncated it, and until the next commit.
func readWALBytes(t *testing.T, f *database.File) int64 {
	var path string
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT file FROM pragma_database_list WHERE name = 'main'").Scan(&path)
	}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path + "-wal")
	if err != nil {
		t.Fatal(err)
	}
	return info.Size()
}

// buildOther is a row of family's for another target of the group, made from a memory of ana's chat: no invalidation of
// bob's chat or of key's target touches it.
func buildOther(epochs suggest.Epochs) suggest.Entry {
	memory := suggest.Dependency{Chat: anas, Memory: "a-lunch"}
	return suggest.Entry{Key: suggest.Key{Space: family, Target: suggest.Target{Canonical: group, Message: "m2"},
		Model: key.Model, Prompt: key.Prompt}, Generation: time.UnixMilli(1), Epochs: epochs,
		Dependencies: []suggest.Dependency{memory},
		Options:      []suggest.Option{{Text: "other", Memories: []suggest.Dependency{memory}}}}
}

// An invalidation of bob's chat, or of the target, makes the row recorded before it stale at once, refuses every
// write while it is in flight, whatever epochs the write read, and refuses one that read them while it was in flight
// even after it finishes. Its Finish deletes exactly the rows depending on what it touched, names their Space once,
// and leaves a write that reads the epochs afresh to land. A target named twice, or flagged and edited at once, is
// counted once.
func TestAnInvalidationRefusesEveryWriteUntilItFinishes(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]suggest.Invalidation{
		"a chat":                            {Chat: bobs, Memories: true},
		"a target":                          {Chat: bobs, Messages: []string{"m1"}},
		"a target named often":              {Chat: bobs, Messages: []string{"m1", "m1", "m1"}},
		"a flagged and an unflagged target": {Chat: bobs, Messages: []string{"m1", "m3"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			before := readEpochs(t, f, key)
			if !put(t, f, buildEntry("yes", 1, before)) || !put(t, f, buildOther(readEpochs(t, f, buildOther(before).Key))) {
				t.Fatal("the rows before the invalidation were not written")
			}

			inv := begin(t, f, change)
			if got := readTexts(t, f); got != nil {
				t.Errorf("options %q while the invalidation is in flight, want a miss", got)
			}
			during := readEpochs(t, f, key)
			if put(t, f, buildEntry("old", 2, before)) {
				t.Error("a write of the epochs read before the invalidation landed")
			}
			if put(t, f, buildEntry("during", 3, during)) {
				t.Error("a write of the epochs read while the invalidation was in flight landed before it finished")
			}
			spaces, err := suggest.FinishInvalidation(t.Context(), f, inv, suggest.Superseded)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(spaces, []string{family}) {
				t.Errorf("Finish named the Spaces %q, want %q once", spaces, family)
			}
			if n := countRows(t, f); n != 1 {
				t.Errorf("%d rows after Finish, want the other target's alone", n)
			}
			if got := readTargetTexts(t, f, buildOther(before).Key); !slices.Equal(got, []string{"other"}) {
				t.Errorf("the other target's options %q, want them as written", got)
			}
			if put(t, f, buildEntry("during", 3, during)) {
				t.Error("a write of the epochs read while the invalidation was in flight landed after it finished")
			}
			if !put(t, f, buildEntry("after", 4, readEpochs(t, f, key))) {
				t.Error("a write of the epochs read after the invalidation was refused")
			}
		})
	}
}

// A target no window flagged, and the target of a chat never registered, are not counted: no row answers them.
func TestAnInvalidationCountsOnlyTargetsARowCanAnswer(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	addFamily(t, f)
	register(t, f, map[suggest.Chat]string{bobs: group})
	for _, c := range []suggest.Invalidation{{Chat: bobs, Messages: []string{"m1"}}, {Chat: anas, Messages: []string{"m1"}}} {
		if inv := begin(t, f, c); !inv.IsEmpty() {
			t.Errorf("Begin of %+v counted %+v, want nothing", c, inv)
		}
	}
	markTarget(t, f)
	if !put(t, f, buildEntry("yes", 1, readEpochs(t, f, key))) {
		t.Error("a write was refused though nothing was in flight")
	}
}

// Two changes of bob's chat overlap. The first one's Finish commits, and its checkpoint cannot finish while a reader
// holds the WAL: it answers ErrNotTruncated with the count it cleared standing, and the second change's count still
// refuses a write. Only the second's Finish opens the cache again.
func TestAnUnfinishedCheckpointLeavesTheOtherWritersMark(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		addFamily(t, f)
		register(t, f, map[suggest.Chat]string{bobs: group})
		markTarget(t, f)
		change := suggest.Invalidation{Chat: bobs, Memories: true}
		first, second := begin(t, f, change), begin(t, f, change)
		held, release := make(chan struct{}), make(chan struct{})
		var reader sync.WaitGroup
		reader.Go(func() {
			if err := f.Read(t.Context(), func(tx *sql.Tx) error {
				var n int
				err := tx.QueryRowContext(t.Context(), "SELECT count(*) FROM chat_epochs").Scan(&n)
				close(held)
				<-release
				return err
			}); err != nil {
				t.Error(err)
			}
		})
		<-held
		_, err := suggest.FinishInvalidation(t.Context(), f, first, suggest.Edited)
		close(release)
		reader.Wait()
		if !errors.Is(err, database.ErrNotTruncated) {
			t.Fatalf("the first Finish answered %v, want ErrNotTruncated", err)
		}
		if put(t, f, buildEntry("yes", 1, readEpochs(t, f, key))) {
			t.Error("a write landed while the second change was in flight")
		}
		if _, err := suggest.FinishInvalidation(t.Context(), f, second, suggest.Edited); err != nil {
			t.Fatal(err)
		}
		if !put(t, f, buildEntry("yes", 1, readEpochs(t, f, key))) {
			t.Error("a write was refused once both changes finished")
		}
	})
}

// A Finish run twice for one Begin fails, rather than count out another change's invalidation.
func TestAFinishRunTwiceIsRefused(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	addFamily(t, f)
	inv := begin(t, f, suggest.Invalidation{Chat: bobs, Memories: true})
	if _, err := suggest.FinishInvalidation(t.Context(), f, inv, suggest.Superseded); err != nil {
		t.Fatal(err)
	}
	if _, err := suggest.FinishInvalidation(t.Context(), f, inv, suggest.Superseded); err == nil {
		t.Error("a second Finish of one Begin counted below zero")
	}
}

// A Finish whose caller has gone still runs: the count clears.
func TestAFinishOutlivesItsCaller(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	addFamily(t, f)
	register(t, f, map[suggest.Chat]string{bobs: group})
	markTarget(t, f)
	inv := begin(t, f, suggest.Invalidation{Chat: bobs, Memories: true})
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := suggest.FinishInvalidation(ctx, f, inv, suggest.Edited); err != nil {
		t.Fatal(err)
	}
	if !put(t, f, buildEntry("yes", 1, readEpochs(t, f, key))) {
		t.Error("a write was refused after a Finish whose caller had gone")
	}
}

// At boot, FinishLeftInvalidations does what each unfinished change's Finish would have: it moves the epoch, clears
// the count and deletes the dependent rows, then checkpoints control.db. With nothing in flight it clears nothing and
// still checkpoints.
func TestFinishLeftInvalidationsEndsWhatAnInterruptedProcessLeft(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		changes []suggest.Invalidation
		cleared int64
		rows    int
	}{
		"nothing in flight":      {nil, 0, 1},
		"a chat and a target":    {[]suggest.Invalidation{{Chat: bobs, Memories: true, Messages: []string{"m1"}}}, 2, 0},
		"one chat counted twice": {[]suggest.Invalidation{{Chat: bobs, Memories: true}, {Chat: bobs, Memories: true}}, 1, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			before := readEpochs(t, f, key)
			put(t, f, buildEntry("yes", 1, before))
			var during suggest.Epochs
			for _, c := range tc.changes {
				begin(t, f, c)
				during = readEpochs(t, f, key)
			}
			cleared, err := suggest.FinishLeftInvalidations(t.Context(), f)
			if err != nil {
				t.Fatal(err)
			}
			if cleared != tc.cleared {
				t.Errorf("the boot's finish found %d chats and targets in flight, want %d", cleared, tc.cleared)
			}
			if wal := readWALBytes(t, f); wal != 0 {
				t.Errorf("the WAL holds %d bytes after the boot's finish, want it truncated", wal)
			}
			if n := countRows(t, f); n != tc.rows {
				t.Errorf("%d rows after the boot's finish, want %d", n, tc.rows)
			}
			if tc.changes != nil && put(t, f, buildEntry("during", 2, during)) {
				t.Error("a write of epochs read while a change was in flight landed after the boot's finish")
			}
			if !put(t, f, buildEntry("after", 3, readEpochs(t, f, key))) {
				t.Error("a write of epochs read after the boot's finish was refused")
			}
		})
	}
}

// addDevices gives ana and bob each a device the server rings, as a proven push registration leaves it.
func addDevices(t *testing.T, f *database.File) {
	writeControl(t, f, func(tx *sql.Tx) error {
		for _, user := range []string{anas.Owner, bobs.Owner} {
			if _, err := tx.ExecContext(t.Context(), "INSERT INTO devices (id, user_id, session, platform, model, "+
				"signed_in_at) VALUES (?, ?, ?, 'android', 'Pixel 9', 1)", "device-"+user, user, "session-"+user); err != nil {
				return err
			}
			if _, err := tx.ExecContext(t.Context(), "INSERT INTO push_registrations (device_id, gateway, token) "+
				"VALUES (?, 'fcm', ?)", "device-"+user, "token-"+user); err != nil {
				return err
			}
		}
		return nil
	})
}

// countRings counts the doorbells waiting for each of ana's and bob's devices.
func countRings(t *testing.T, f *database.File) map[string]int {
	rung := map[string]int{}
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		for _, user := range []string{anas.Owner, bobs.Owner} {
			var n int
			if err := tx.QueryRowContext(t.Context(), "SELECT count(*) FROM deferred WHERE kind = 'doorbell' AND "+
				"key = ?", "device-"+user+"/").Scan(&n); err != nil {
				return err
			}
			rung[user] = n
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return rung
}

// A delete's finish rings every member of each Space it deleted a row from, in its own transaction, so their phones
// drop the options it held; an edit's or a supersession's rings no one, since a stale option leaks nothing; and the
// boot, which cannot tell one left by a delete, rings for every row it deletes.
func TestOnlyADeletesFinishRingsTheMembers(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		finish func(f *database.File, inv suggest.InvalidationInFlight) error
		want   int
	}{
		"a supersession": {func(f *database.File, inv suggest.InvalidationInFlight) error {
			_, err := suggest.FinishInvalidation(t.Context(), f, inv, suggest.Superseded)
			return err
		}, 0},
		"an edit": {func(f *database.File, inv suggest.InvalidationInFlight) error {
			_, err := suggest.FinishInvalidation(t.Context(), f, inv, suggest.Edited)
			return err
		}, 0},
		"a delete": {func(f *database.File, inv suggest.InvalidationInFlight) error {
			_, err := suggest.FinishInvalidation(t.Context(), f, inv, suggest.Deleted)
			return err
		}, 1},
		"the boot, after a lost process": {func(f *database.File, _ suggest.InvalidationInFlight) error {
			_, err := suggest.FinishLeftInvalidations(t.Context(), f)
			return err
		}, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			addDevices(t, f)
			if !put(t, f, buildEntry("yes", 1, readEpochs(t, f, key))) {
				t.Fatal("the row was not written")
			}
			inv := begin(t, f, suggest.Invalidation{Chat: bobs, Memories: true})
			if err := tc.finish(f, inv); err != nil {
				t.Fatal(err)
			}
			if n := countRows(t, f); n != 0 {
				t.Errorf("the cache holds %d rows; want the dependent row gone", n)
			}
			want := map[string]int{anas.Owner: tc.want, bobs.Owner: tc.want}
			if got := countRings(t, f); !maps.Equal(got, want) {
				t.Errorf("the finish left doorbells %v; want %v", got, want)
			}
		})
	}
}
