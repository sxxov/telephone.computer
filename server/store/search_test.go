package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/store/tenant"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/encoder"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/tokenizer/rebuild"
	rebuilddb "telephone.computer/shared/tokenizer/rebuild/gen"
)

const (
	searchBeforeRebuild = "0004_memory_search.sql"
	searchWithRebuild   = "0005_memory_search_rebuild.sql"
	// largeTenant is a heavy user's memory file: a memory every few messages of a long history.
	largeTenant = 20_000
)

// openSearchFixture opens the tenant file at path with migrations, as the server does, on a driver of its own whose
// rebuild encoder reports each format it uses.
func openSearchFixture(t testing.TB, path string, migrations fs.FS, encoded func(int64)) *database.File {
	d := buildSearchTextDriver(func(format int64, text string) (string, error) {
		encoded(format)
		return encoder.IndexTextAs(format, text)
	})
	f, _, err := openFile(t.Context(), d, path, migrations)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func closeSearchFixture(t testing.TB, f *database.File) {
	if err := f.Close(); err != nil {
		t.Error(err)
	}
}

// makeMemory returns a memory of chat "chat" with content, added i-th.
func makeMemory(i int, content string) tenantdb.AddMemoryParams {
	return tenantdb.AddMemoryParams{ID: fmt.Sprintf("m%06d", i), ChatKey: "chat", WindowKey: "w", Content: content,
		Speaker: "s", Subject: "", SourceStart: int64(i), SourceEnd: int64(i) + 1, Vector: []byte{}, Model: "m",
		Prompt: "p", CreatedAt: int64(i)}
}

// makeNumberedMemories returns n memories, the i-th's rowid i+1, none holding matchword.
func makeNumberedMemories(n int) []tenantdb.AddMemoryParams {
	memories := make([]tenantdb.AddMemoryParams, n)
	for i := range memories {
		memories[i] = makeMemory(i, fmt.Sprintf("filler memory %d", i))
	}
	return memories
}

func addMemories(ctx context.Context, f *database.File, memories ...tenantdb.AddMemoryParams) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		q := tenantdb.New(tx)
		for _, m := range memories {
			if err := q.AddMemory(ctx, m); err != nil {
				return err
			}
		}
		return nil
	})
}

// seedPendingSearch writes memories through 0004's trigger, before the rebuild's migration.
func seedPendingSearch(t testing.TB, path string, memories []tenantdb.AddMemoryParams) {
	previous := openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchBeforeRebuild), encoder.IgnoreFormat)
	if err := errors.Join(addMemories(t.Context(), previous, memories...), previous.Close()); err != nil {
		t.Fatal(err)
	}
}

func assertSearchProgress(t testing.TB, f *database.File, want rebuilddb.SearchRebuildProgressRow) {
	var got rebuilddb.SearchRebuildProgressRow
	err := f.Read(t.Context(), func(tx *sql.Tx) error {
		var err error
		got, err = rebuilddb.New(tx).SearchRebuildProgress(t.Context())
		return err
	})
	if err != nil || got != want {
		t.Fatalf("search progress = %+v (%v), want %+v", got, err, want)
	}
}

func advanceSearchRebuild(t testing.TB, f *database.File) bool {
	done, err := rebuild.RunStep(t.Context(), f, openMemorySearchIndex)
	if err != nil {
		t.Fatal(err)
	}
	return done
}

func finishSearchRebuild(t testing.TB, f *database.File) {
	for !advanceSearchRebuild(t, f) {
	}
}

// findMatching finds the ids ListMatchingMemories finds among chat's memories with an expression for each format's
// rows.
func findMatching(t testing.TB, f *database.File, source, target string, limit int64) []string {
	var ids []string
	err := f.Read(t.Context(), func(tx *sql.Tx) error {
		state, err := rebuilddb.New(tx).SearchRebuildProgress(t.Context())
		if err != nil {
			return err
		}
		rows, err := tenantdb.New(tx).ListMatchingMemories(t.Context(), tenantdb.ListMatchingMemoriesParams{
			Cursor: state.Cursor, HighWater: state.HighWater, SourceMatch: source, TargetMatch: target,
			Chats: `["chat"]`, Limit: limit,
		})
		for _, row := range rows {
			ids = append(ids, row.ID)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(ids)
	return ids
}

func assertMatching(t testing.TB, f *database.File, source, target string, limit int64, want ...string) {
	if got := findMatching(t, f, source, target, limit); !slices.Equal(got, want) {
		t.Fatalf("matching %q and %q found %v, want %v", source, target, got, want)
	}
}

// readIndexed reads what memory_fts holds for the memory added i-th, whose rowid is i+1 unless a delete freed it.
func readIndexed(t testing.TB, f *database.File, id string) string {
	var text string
	err := f.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRow(`SELECT f.text FROM memory_fts AS f JOIN memories AS m ON m.rowid = f.rowid WHERE m.id = ?`,
			id).Scan(&text)
	})
	if err != nil {
		t.Fatal(err)
	}
	return text
}

func TestOpeningALargeTenantFileOpensItsRebuildWithoutIndexing(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	seedPendingSearch(t, path, makeNumberedMemories(largeTenant))
	var calls atomic.Int64
	f := openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild, 8), func(int64) {
		calls.Add(1)
	})
	defer closeSearchFixture(t, f)
	if calls.Load() != 0 {
		t.Fatalf("opening the upgrade indexed %d memories, want 0", calls.Load())
	}
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{Source: 7, Target: 8, Desired: 8, HighWater: largeTenant})
	open, err := isSearchRebuildOpen(t.Context(), f)
	if err != nil || !open {
		t.Fatalf("the boot finds the rebuild open: %v (%v), want true", open, err)
	}
	commit := f.WaitNextCommit()
	advanceSearchRebuild(t, f)
	if calls.Load() != rebuild.Batch {
		t.Fatalf("one step indexed %d memories, want %d", calls.Load(), rebuild.Batch)
	}
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{
		Source: 7, Target: 8, Desired: 8, Cursor: rebuild.Batch, HighWater: largeTenant,
	})
	select {
	case <-commit:
		t.Error("a step that changes only how memories are indexed woke the file's observers")
	default:
	}
}

func TestSearchFindsTheSameMemoriesDuringARebuild(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	memories := makeNumberedMemories(132)
	for _, i := range []int{0, 5, rebuild.Batch, rebuild.Batch + 1} {
		memories[i].Content = fmt.Sprintf("matchword sharedword %d", i)
	}
	for _, i := range []int{1, 2, rebuild.Batch + 2, rebuild.Batch + 3} {
		memories[i].Content = "matchword matchword sharedword"
	}
	memories[1].ChatKey, memories[rebuild.Batch+2].ChatKey = "unassigned", "unassigned"
	seedPendingSearch(t, path, memories)
	all := []string{"m000000", "m000005", "m000128", "m000129"}
	before := openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild), encoder.IgnoreFormat)
	if err := before.Write(t.Context(), func(tx *sql.Tx) error {
		return tenantdb.New(tx).Invalidate(t.Context(), []string{"m000002", "m000131"})
	}); err != nil {
		t.Fatal(err)
	}
	assertMatching(t, before, `"matchword"*`, `"matchword"*`, 10, all...)
	closeSearchFixture(t, before)

	f := openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild, 8), encoder.IgnoreFormat)
	defer closeSearchFixture(t, f)
	for _, step := range []string{"open", "one step", "done"} {
		switch step {
		case "one step":
			advanceSearchRebuild(t, f)
			assertMatching(t, f, `"matchword"*`, "", 2, "m000128", "m000129")
			assertMatching(t, f, "", `"eightword"*`, 2, "m000000", "m000005")
		case "done":
			finishSearchRebuild(t, f)
		}
		assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, all...)
		assertMatching(t, f, `"sharedword"*`, `"sharedword"*`, 10, all...)
		if got := findMatching(t, f, `"matchword"*`, `"eightword"*`, 3); len(got) != 3 {
			t.Errorf("%s: a limit of 3 found %v", step, got)
		}
	}
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{Source: 7, Target: 8, Desired: 8, Cursor: 132, HighWater: 132})
	assertMatching(t, f, `"matchword"*`, "", 10)
}

// memories has no AUTOINCREMENT: once the top rows of an open range are deleted, a new memory takes a rowid inside it.
func TestAMemoryAddedDuringARebuildIsIndexedInItsRangesFormat(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	seedPendingSearch(t, path, makeNumberedMemories(130))
	f := openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild, 8), encoder.IgnoreFormat)
	defer closeSearchFixture(t, f)
	advanceSearchRebuild(t, f)
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		return tenantdb.New(tx).DeleteMemories(t.Context(), []string{"m000129"})
	}); err != nil {
		t.Fatal(err)
	}
	if err := addMemories(t.Context(), f, makeMemory(200, "matchword reused")); err != nil {
		t.Fatal(err)
	}
	if got := readIndexed(t, f, "m000200"); got != "matchword reused" {
		t.Fatalf("a memory added at a pending rowid is indexed as %q, want format 7", got)
	}
	assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, "m000200")
	advanceSearchRebuild(t, f)
	if err := addMemories(t.Context(), f, makeMemory(201, "matchword above")); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"m000200", "m000201"} {
		if got := readIndexed(t, f, id); !strings.HasPrefix(got, "eightword") {
			t.Errorf("memory %s is indexed as %q, want format 8", id, got)
		}
	}
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{Source: 7, Target: 8, Desired: 8, Cursor: 130, HighWater: 130})
	assertMatching(t, f, "", `"eightword"*`, 10, "m000200", "m000201")
}

func TestAChainedFormatChangeRunsEachRangeInTurn(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	memories := makeNumberedMemories(130)
	memories[0].Content, memories[129].Content = "matchword first", "matchword last"
	seedPendingSearch(t, path, memories)
	closeSearchFixture(t, openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild, 8),
		encoder.IgnoreFormat))
	var calls atomic.Int64
	f := openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild, 8, 9),
		func(int64) { calls.Add(1) })
	defer closeSearchFixture(t, f)
	if calls.Load() != 0 {
		t.Fatalf("the chained migration indexed %d memories at open, want 0", calls.Load())
	}
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{Source: 7, Target: 8, Desired: 9, HighWater: 130})
	if err := addMemories(t.Context(), f, makeMemory(200, "matchword added")); err != nil {
		t.Fatal(err)
	}
	want := []string{"m000000", "m000129", "m000200"}
	if advanceSearchRebuild(t, f) {
		t.Fatal("the first step finished both formats")
	}
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{
		Source: 7, Target: 8, Desired: 9, Cursor: rebuild.Batch, HighWater: 130,
	})
	assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, want...)
	advanceSearchRebuild(t, f)
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{Source: 8, Target: 9, Desired: 9, HighWater: 131})
	assertMatching(t, f, `"eightword"*`, `"nineword"*`, 10, want...)
	finishSearchRebuild(t, f)
	assertSearchProgress(t, f, rebuilddb.SearchRebuildProgressRow{Source: 8, Target: 9, Desired: 9, Cursor: 131, HighWater: 131})
	assertMatching(t, f, "", `"nineword"*`, 10, want...)
}

// A memory deleted after the step re-indexed it, and one deleted while it waits, leave no word of either format in
// the file or its WAL once a checkpoint has run, as a delete that removes content does before it answers.
func TestADeletedMemoryLeavesNoWordsOfEitherFormat(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	memories := makeNumberedMemories(130)
	sentinel := strings.Repeat(sink.Sentinel+" ", 200)
	memories[0].Content, memories[129].Content = sentinel, sentinel
	seedPendingSearch(t, path, memories)
	f := openSearchFixture(t, path, encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild, 8), encoder.IgnoreFormat)
	defer closeSearchFixture(t, f)
	advanceSearchRebuild(t, f)
	if got := readIndexed(t, f, "m000000"); !strings.HasPrefix(got, "eightword"+sink.Sentinel) {
		t.Fatalf("the stepped memory is indexed as %.40q…, want format 8", got)
	}
	if err := f.Checkpoint(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, held, err := sink.FindSentinelInFile(path); err != nil || !held {
		t.Fatalf("the file holds none of the memories to begin with (%v)", err)
	}
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		return tenantdb.New(tx).DeleteMemories(t.Context(), []string{"m000000", "m000129"})
	}); err != nil {
		t.Fatal(err)
	}
	if err := f.Checkpoint(t.Context()); err != nil {
		t.Fatal(err)
	}
	wal, _ := ListSideFiles(path)
	for _, file := range []string{path, wal} {
		if form, held, err := sink.FindSentinelInFile(file); err != nil || held {
			t.Errorf("%s holds a deleted memory's words (%s), %v", filepath.Base(file), form, err)
		}
	}
}

// The boot lists the tenant files with a range open. RebuildSearch finishes each through the server's Tenants,
// skips files closed for erasure, and logs one it cannot open by its error's class alone.
func TestTheBootsRebuildRunsEachOpenFileToItsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, dir := t.Context(), t.TempDir()
		if err := os.Mkdir(filepath.Join(dir, TenantFiles), 0o700); err != nil {
			t.Fatal(err)
		}
		for _, user := range []string{"idle", "open", "erased"} {
			f, err := OpenTenant(ctx, FormatTenantFilePath(dir, user))
			if err != nil {
				t.Fatal(err)
			}
			err = addMemories(ctx, f, makeNumberedMemories(300)...)
			if user != "idle" {
				err = errors.Join(err, f.Write(ctx, func(tx *sql.Tx) error {
					_, err := tx.Exec(`UPDATE search_rebuild SET cursor = 0, high_water = 300`)
					return err
				}))
			}
			if err := errors.Join(err, f.Close()); err != nil {
				t.Fatal(err)
			}
		}
		w := sink.New(t)
		data, err := Open(ctx, dir, time.Now(), func(context.Context, string) error { return nil })
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := data.Close(); err != nil {
				t.Error(err)
			}
		}()
		if !slices.Equal(data.Rebuilding, []string{"erased", "open"}) {
			t.Fatalf("the boot lists %v as rebuilding, want [erased open]", data.Rebuilding)
		}
		if err := data.Tenants.Close(ctx, "erased"); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(FormatTenantFilePath(dir, "broken"), []byte(sink.Sentinel), 0o600); err != nil {
			t.Fatal(err)
		}
		RebuildSearch(ctx, data.Tenants, append(data.Rebuilding, "broken"), slog.New(slog.NewJSONHandler(w, nil)))
		sink.Clean(t, w, "a memory search rebuild stopped")
		for user, want := range map[string]rebuilddb.SearchRebuildProgressRow{
			"open":   {Source: 7, Target: 7, Desired: 7, Cursor: 300, HighWater: 300},
			"erased": {Source: 7, Target: 7, Desired: 7, HighWater: 300},
		} {
			f, err := OpenTenant(ctx, FormatTenantFilePath(dir, user))
			if err != nil {
				t.Fatal(err)
			}
			assertSearchProgress(t, f, want)
			closeSearchFixture(t, f)
		}
	})
}

// One step's time on a large tenant file: go test -bench RunStep -run '^$' ./server/store.
func BenchmarkRunStep(b *testing.B) {
	path := filepath.Join(b.TempDir(), "tenant.db")
	seedPendingSearch(b, path, makeNumberedMemories(largeTenant))
	f := openSearchFixture(b, path, encoder.CopyMigrations(b, tenant.Migrations, searchWithRebuild, 8), encoder.IgnoreFormat)
	defer closeSearchFixture(b, f)
	for b.Loop() {
		if advanceSearchRebuild(b, f) {
			b.StopTimer()
			if err := f.Write(b.Context(), func(tx *sql.Tx) error {
				_, err := tx.Exec(`UPDATE search_rebuild SET cursor = 0`)
				return err
			}); err != nil {
				b.Fatal(err)
			}
			b.StartTimer()
		}
	}
}
