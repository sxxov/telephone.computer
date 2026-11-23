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
	"testing/fstest"
	"testing/synctest"

	"telephone.computer/server/ingest"
	"telephone.computer/server/store/tenant"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/searchtext"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/sqltx"
)

const (
	searchBeforeRebuild = "0004_memory_search.sql"
	searchWithRebuild   = "0005_memory_search_rebuild.sql"
	requestSearch8      = "UPDATE search_rebuild SET desired = 8;"
	requestSearch9      = "UPDATE search_rebuild SET desired = 9;"
	// largeTenant is a heavy user's memory file: a memory every few messages of a long history.
	largeTenant = 20_000
)

// searchFixtureMigrations copies a tenant file's real migrations through last and appends test-only format requests.
// Formats 8 and 9 are fixtures: a production file indexes in format 7 until a migration changes it.
func searchFixtureMigrations(t testing.TB, last string, requests ...string) fstest.MapFS {
	migrations := fstest.MapFS{}
	names, err := fs.Glob(tenant.Migrations, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		if name <= last {
			body, err := tenant.Migrations.ReadFile(name)
			if err != nil {
				t.Fatal(err)
			}
			migrations[name] = &fstest.MapFile{Data: body}
		}
	}
	for i, request := range requests {
		migrations[[]string{"0090_fixture_search_8.sql", "0091_fixture_search_9.sql"}[i]] = &fstest.MapFile{Data: []byte(request)}
	}
	return migrations
}

// fixtureWord is what formats 8 and 9 write in place of matchword, and before the sentinel.
func fixtureWord(format int64) string {
	return map[int64]string{8: "eightword", 9: "nineword"}[format]
}

// fixtureSearchEncoding is format 7's encoding, with each word fixtureWord marks for formats 8 and 9: one token in
// place of another, so BM25 ranks the same rows the same in each format.
func fixtureSearchEncoding(format int64, text string) (string, error) {
	word := fixtureWord(format)
	if word == "" {
		return searchtext.IndexTextAs(format, text)
	}
	return strings.NewReplacer("matchword", word, logtest.Sentinel, word+logtest.Sentinel).
		Replace(searchtext.IndexText7(text)), nil
}

// openSearchFixture opens the tenant file at path with migrations, as the server does, on a driver of its own whose
// encoders report each format they encode in.
func openSearchFixture(t testing.TB, path string, migrations fs.FS, encoded func(int64)) *sqltx.File {
	d := searchTextDriver(func(format int64, text string) (string, error) {
		encoded(format)
		return fixtureSearchEncoding(format, text)
	})
	f, _, err := openFile(t.Context(), d, path, migrations)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func ignoreSearchEncoding(int64) {}

func closeSearchFixture(t testing.TB, f *sqltx.File) {
	if err := f.Close(); err != nil {
		t.Error(err)
	}
}

// memory is a memory of chat "chat" with content, added i-th.
func memory(i int, content string) tenantdb.AddMemoryParams {
	return tenantdb.AddMemoryParams{ID: fmt.Sprintf("m%06d", i), ChatKey: "chat", WindowKey: "w", Content: content,
		Speaker: "s", Subject: "", SourceStart: int64(i), SourceEnd: int64(i) + 1, Vector: []byte{}, Model: "m",
		Prompt: "p", CreatedAt: int64(i)}
}

// numbered is n memories, the i-th's rowid i+1, none holding matchword.
func numbered(n int) []tenantdb.AddMemoryParams {
	memories := make([]tenantdb.AddMemoryParams, n)
	for i := range memories {
		memories[i] = memory(i, fmt.Sprintf("filler memory %d", i))
	}
	return memories
}

func addMemories(ctx context.Context, f *sqltx.File, memories ...tenantdb.AddMemoryParams) error {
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
	previous := openSearchFixture(t, path, searchFixtureMigrations(t, searchBeforeRebuild), ignoreSearchEncoding)
	if err := errors.Join(addMemories(t.Context(), previous, memories...), previous.Close()); err != nil {
		t.Fatal(err)
	}
}

func assertSearchProgress(t testing.TB, f *sqltx.File, want [5]int64) {
	var got [5]int64
	err := f.Read(context.Background(), func(tx *sql.Tx) error {
		return tx.QueryRow(`SELECT source, target, desired, cursor, high_water FROM search_rebuild`).
			Scan(&got[0], &got[1], &got[2], &got[3], &got[4])
	})
	if err != nil || got != want {
		t.Fatalf("search progress = %v (%v), want %v", got, err, want)
	}
}

func stepSearchRebuild(t testing.TB, f *sqltx.File) bool {
	done, err := RebuildSearchStep(t.Context(), f)
	if err != nil {
		t.Fatal(err)
	}
	return done
}

func finishSearchRebuild(t testing.TB, f *sqltx.File) {
	for !stepSearchRebuild(t, f) {
	}
}

// matching is the ids MatchingMemories finds among chat's memories with an expression for each format's rows.
func matching(t testing.TB, f *sqltx.File, source, target string, limit int64) []string {
	var ids []string
	err := f.Read(t.Context(), func(tx *sql.Tx) error {
		rows, err := tenantdb.New(tx).MatchingMemories(t.Context(), tenantdb.MatchingMemoriesParams{
			SourceMatch: source, TargetMatch: target, Chats: `["chat"]`, Limit: limit,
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

func assertMatching(t testing.TB, f *sqltx.File, source, target string, limit int64, want ...string) {
	if got := matching(t, f, source, target, limit); !slices.Equal(got, want) {
		t.Fatalf("matching %q and %q found %v, want %v", source, target, got, want)
	}
}

// indexed is what memory_fts holds for the memory added i-th, whose rowid is i+1 unless a delete freed it.
func indexed(t testing.TB, f *sqltx.File, id string) string {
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
	seedPendingSearch(t, path, numbered(largeTenant))
	var calls atomic.Int64
	f := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), func(int64) {
		calls.Add(1)
	})
	defer closeSearchFixture(t, f)
	if calls.Load() != 0 {
		t.Fatalf("opening the upgrade indexed %d memories, want 0", calls.Load())
	}
	assertSearchProgress(t, f, [5]int64{7, 8, 8, 0, largeTenant})
	open, err := searchRebuildOpen(t.Context(), f)
	if err != nil || !open {
		t.Fatalf("the boot finds the rebuild open: %v (%v), want true", open, err)
	}
	commit := f.NextCommit()
	stepSearchRebuild(t, f)
	if calls.Load() != searchRebuildBatch {
		t.Fatalf("one step indexed %d memories, want %d", calls.Load(), searchRebuildBatch)
	}
	assertSearchProgress(t, f, [5]int64{7, 8, 8, searchRebuildBatch, largeTenant})
	select {
	case <-commit:
		t.Error("a step that changes only how memories are indexed woke the file's observers")
	default:
	}
}

func TestSearchFindsTheSameMemoriesDuringARebuild(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	memories := numbered(130)
	for _, i := range []int{0, 5, 128, 129} {
		memories[i].Content = fmt.Sprintf("matchword sharedword %d", i)
	}
	seedPendingSearch(t, path, memories)
	all := []string{"m000000", "m000005", "m000128", "m000129"}
	before := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild), ignoreSearchEncoding)
	assertMatching(t, before, `"matchword"*`, `"matchword"*`, 10, all...)
	closeSearchFixture(t, before)

	f := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), ignoreSearchEncoding)
	defer closeSearchFixture(t, f)
	for _, step := range []string{"open", "one step", "done"} {
		switch step {
		case "one step":
			stepSearchRebuild(t, f)
		case "done":
			finishSearchRebuild(t, f)
		}
		assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, all...)
		assertMatching(t, f, `"sharedword"*`, `"sharedword"*`, 10, all...)
		if got := matching(t, f, `"matchword"*`, `"eightword"*`, 3); len(got) != 3 {
			t.Errorf("%s: a limit of 3 found %v", step, got)
		}
	}
	assertSearchProgress(t, f, [5]int64{7, 8, 8, 130, 130})
	assertMatching(t, f, `"matchword"*`, "", 10)
}

// MatchMemories plans the words for each range's format: an open range of format 7 into 7 finds what an idle file
// does.
func TestMatchMemoriesPlansTheWordsForEachRange(t *testing.T) {
	t.Parallel()
	f, err := OpenTenant(t.Context(), filepath.Join(t.TempDir(), "tenant.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer closeSearchFixture(t, f)
	memories := numbered(4)
	memories[0].Content, memories[3].Content = "kafé matchword", "明天见 matchword"
	if err := addMemories(t.Context(), f, memories...); err != nil {
		t.Fatal(err)
	}
	match := func(words string) []string {
		var ids []string
		err := f.Read(t.Context(), func(tx *sql.Tx) error {
			rows, err := ingest.MatchMemories(t.Context(), tenantdb.New(tx), sensitive.NewText(words), `["chat"]`, 10)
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
	idle := [][]string{match("kafe"), match("明天"), match("matchword")}
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.Exec(`UPDATE search_rebuild SET cursor = 0, high_water = 2`)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if open := [][]string{match("kafe"), match("明天"), match("matchword")}; !slices.EqualFunc(open, idle, slices.Equal) ||
		len(idle[2]) != 2 {
		t.Fatalf("with a range open, MatchMemories found %v, idle %v", open, idle)
	}
}

// memories has no AUTOINCREMENT: once the top rows of an open range are deleted, a new memory takes a rowid inside it.
func TestAMemoryAddedDuringARebuildIsIndexedInItsRangesFormat(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	seedPendingSearch(t, path, numbered(130))
	f := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), ignoreSearchEncoding)
	defer closeSearchFixture(t, f)
	stepSearchRebuild(t, f)
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		return tenantdb.New(tx).DeleteMemories(t.Context(), []string{"m000129"})
	}); err != nil {
		t.Fatal(err)
	}
	if err := addMemories(t.Context(), f, memory(200, "matchword reused")); err != nil {
		t.Fatal(err)
	}
	if got := indexed(t, f, "m000200"); got != "matchword reused" {
		t.Fatalf("a memory added at a pending rowid is indexed as %q, want format 7", got)
	}
	assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, "m000200")
	stepSearchRebuild(t, f)
	if err := addMemories(t.Context(), f, memory(201, "matchword above")); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"m000200", "m000201"} {
		if got := indexed(t, f, id); !strings.HasPrefix(got, "eightword") {
			t.Errorf("memory %s is indexed as %q, want format 8", id, got)
		}
	}
	assertSearchProgress(t, f, [5]int64{7, 8, 8, 130, 130})
	assertMatching(t, f, "", `"eightword"*`, 10, "m000200", "m000201")
}

func TestAChainedFormatChangeRunsEachRangeInTurn(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	memories := numbered(130)
	memories[0].Content, memories[129].Content = "matchword first", "matchword last"
	seedPendingSearch(t, path, memories)
	closeSearchFixture(t, openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8),
		ignoreSearchEncoding))
	var calls atomic.Int64
	f := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8, requestSearch9),
		func(int64) { calls.Add(1) })
	defer closeSearchFixture(t, f)
	if calls.Load() != 0 {
		t.Fatalf("the chained migration indexed %d memories at open, want 0", calls.Load())
	}
	assertSearchProgress(t, f, [5]int64{7, 8, 9, 0, 130})
	if err := addMemories(t.Context(), f, memory(200, "matchword added")); err != nil {
		t.Fatal(err)
	}
	want := []string{"m000000", "m000129", "m000200"}
	if stepSearchRebuild(t, f) {
		t.Fatal("the first step finished both formats")
	}
	assertSearchProgress(t, f, [5]int64{7, 8, 9, 128, 130})
	assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, want...)
	stepSearchRebuild(t, f)
	assertSearchProgress(t, f, [5]int64{8, 9, 9, 0, 131})
	assertMatching(t, f, `"eightword"*`, `"nineword"*`, 10, want...)
	finishSearchRebuild(t, f)
	assertSearchProgress(t, f, [5]int64{8, 9, 9, 131, 131})
	assertMatching(t, f, "", `"nineword"*`, 10, want...)
}

// A memory deleted after the step re-indexed it, and one deleted while it waits, leave no word of either format in
// the file or its WAL once a checkpoint has run, as a delete that removes content does before it answers.
func TestADeletedMemoryLeavesNoWordsOfEitherFormat(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	memories := numbered(130)
	sentinel := strings.Repeat(logtest.Sentinel+" ", 200)
	memories[0].Content, memories[129].Content = sentinel, sentinel
	seedPendingSearch(t, path, memories)
	f := openSearchFixture(t, path, searchFixtureMigrations(t, searchWithRebuild, requestSearch8), ignoreSearchEncoding)
	defer closeSearchFixture(t, f)
	stepSearchRebuild(t, f)
	if got := indexed(t, f, "m000000"); !strings.HasPrefix(got, "eightword"+logtest.Sentinel) {
		t.Fatalf("the stepped memory is indexed as %.40q…, want format 8", got)
	}
	if err := f.Checkpoint(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, held, err := logtest.FileHolds(path); err != nil || !held {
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
	wal, _ := SideFiles(path)
	for _, file := range []string{path, wal} {
		if form, held, err := logtest.FileHolds(file); err != nil || held {
			t.Errorf("%s holds a deleted memory's words (%s), %v", filepath.Base(file), form, err)
		}
	}
}

// The boot lists the tenant files with a range open, and RebuildSearch runs each to its end, a step at a time, taking
// each file for one step only, passing over one closed for its erasure and logging one it cannot open, by its error's
// class alone.
func TestTheBootsRebuildRunsEachOpenFileToItsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		if err := os.Mkdir(filepath.Join(dir, TenantsName), 0o700); err != nil {
			t.Fatal(err)
		}
		migrations := searchFixtureMigrations(t, searchWithRebuild, requestSearch8)
		for _, user := range []string{"idle", "one", "two"} {
			path := TenantPath(dir, user)
			if user != "idle" {
				seedPendingSearch(t, path, numbered(300))
			}
			closeSearchFixture(t, openSearchFixture(t, path, migrations, ignoreSearchEncoding))
		}
		var opens, releases int
		open := func(ctx context.Context, user string) (*sqltx.File, func() error, error) {
			switch user {
			case "erased":
				return nil, nil, ErrClosed
			case "broken":
				return nil, nil, fmt.Errorf("open %s: %w", logtest.Sentinel, fs.ErrPermission)
			}
			opens++
			f := openSearchFixture(t, TenantPath(dir, user), migrations, ignoreSearchEncoding)
			return f, func() error { releases++; return f.Close() }, nil
		}
		w := logtest.New(t)
		RebuildSearch(t.Context(), open, []string{"one", "erased", "broken", "two"}, slog.New(slog.NewJSONHandler(w, nil)))
		if opens != 6 || releases != opens {
			t.Errorf("the rebuild took files %d times and let go %d times, want 6 each: three steps a file", opens,
				releases)
		}
		for _, user := range []string{"one", "two"} {
			f := openSearchFixture(t, TenantPath(dir, user), migrations, ignoreSearchEncoding)
			assertSearchProgress(t, f, [5]int64{7, 8, 8, 300, 300})
			closeSearchFixture(t, f)
		}
		logtest.Clean(t, w, "a memory search rebuild stopped")
	})
}

// One step's time on a large tenant file: go test -bench RebuildSearchStep -run '^$' ./server/store.
func BenchmarkRebuildSearchStep(b *testing.B) {
	path := filepath.Join(b.TempDir(), "tenant.db")
	seedPendingSearch(b, path, numbered(largeTenant))
	f := openSearchFixture(b, path, searchFixtureMigrations(b, searchWithRebuild, requestSearch8), ignoreSearchEncoding)
	defer closeSearchFixture(b, f)
	for b.Loop() {
		if stepSearchRebuild(b, f) {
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
