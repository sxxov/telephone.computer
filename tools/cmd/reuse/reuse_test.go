package main

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/passes"
)

// makeCheck returns a task over every file but plan/, as mise.toml's widest check tasks declare theirs.
func makeCheck(root string) mise.Task {
	return mise.Task{Name: "check:x", Dir: root, Sources: []string{"**/*", "!plan/**/*"}}
}

// makeJob returns a job for task in repo, over store, whose runs go to ran.
func makeJob(t *testing.T, repo *fixture.Repo, store passes.Store, ran *[]fixture.RunnerCall) Job {
	t.Helper()
	root := mise.ResolvePath(repo.Dir)
	var out strings.Builder
	t.Cleanup(func() {
		if t.Failed() {
			t.Log(out.String())
		}
	})
	return Job{Store: store, Root: root, Task: makeCheck(root), Env: []string{"GOFLAGS=-tags=x"}, Out: &out,
		Run: fixture.FakeRunner(t, ran)}
}

func makeStore(t *testing.T) passes.Store {
	return passes.Store{Dir: filepath.Join(t.TempDir(), "passes"), Now: time.Now}
}

func makeRepo(t *testing.T) *fixture.Repo {
	r := fixture.NewRepo(t)
	r.Commit("start", map[string]string{".gitignore": "/out/\n", "main.go": "package main\n",
		"plan/ticket.md": "a\n", "mise.toml": "[tasks]\n"})
	return r
}

// A run that passed answers the next run of the same inputs, which runs nothing and exits 0.
func TestASecondRunOfTheSameInputsIsReused(t *testing.T) {
	var ran []fixture.RunnerCall
	job := makeJob(t, makeRepo(t), makeStore(t), &ran)
	for range 2 {
		if code := job.RunReusing(t.Context(), []string{"go", "vet", "./..."}, Options{}); code != 0 {
			t.Fatalf("exit %d", code)
		}
	}
	if len(ran) != 1 {
		t.Errorf("ran %d times; want once, the second reused", len(ran))
	}
}

// Two worktrees with the same files share a pass, though each run line names its own folder, as {{config_root}}
// renders it.
func TestAPassAnswersInEveryWorktree(t *testing.T) {
	store := makeStore(t)
	var ran []fixture.RunnerCall
	for range 2 {
		repo := makeRepo(t)
		job := makeJob(t, repo, store, &ran)
		args := []string{"go", "run", filepath.Join(job.Root, "tools/cmd/heavy"), "-derivedDataPath",
			filepath.Join(job.Root, ".build/x")}
		if code := job.RunReusing(t.Context(), args, Options{}); code != 0 {
			t.Fatalf("exit %d", code)
		}
	}
	if len(ran) != 1 {
		t.Errorf("ran %d times; want once, the second worktree reusing the first's pass", len(ran))
	}
}

// With reuse off, as the gate and the nightly run every step, a recorded pass answers nothing: the command runs.
func TestOffRunsTheCommandWhateverPassesTheStoreHolds(t *testing.T) {
	var ran []fixture.RunnerCall
	job := makeJob(t, makeRepo(t), makeStore(t), &ran)
	args := []string{"go", "vet", "./..."}
	if code := job.RunReusing(t.Context(), args, Options{}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	job.Off = true
	for range 2 {
		if code := job.RunReusing(t.Context(), args, Options{}); code != 0 {
			t.Fatalf("exit %d", code)
		}
	}
	if len(ran) != 3 {
		t.Errorf("ran %d times; want every run with reuse off to run the command", len(ran))
	}
}

// A failed run records nothing, and a run whose inputs changed while it ran records nothing for the inputs it started
// from.
func TestOnlyAPassOfUnchangedInputsIsRecorded(t *testing.T) {
	repo := makeRepo(t)
	store := makeStore(t)
	var ran []fixture.RunnerCall
	job := makeJob(t, repo, store, &ran)
	args := []string{"go", "vet", "./..."}
	fake := job.Run
	job.Run = func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		_ = fake(ctx, spec, name, args...)
		return command.Run(ctx, command.Spec{}, "sh", "-c", "exit 3")
	}
	if code := job.RunReusing(t.Context(), args, Options{}); code != 3 {
		t.Fatalf("exit %d; want the command's 3", code)
	}
	job.Run = func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		writeFile(t, repo.Dir, "main.go", "package main // saved mid-run\n")
		return fake(ctx, spec, name, args...)
	}
	if code := job.RunReusing(t.Context(), args, Options{}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	removeFile(t, repo.Dir, "main.go")()
	repo.RunGit("checkout", "--", "main.go")
	job.Run = fake
	if code := job.RunReusing(t.Context(), args, Options{}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	if len(ran) != 3 {
		t.Errorf("ran %d times; want the run after a failure and after a mid-run edit to run again", len(ran))
	}
}

// A key with doubt runs and records nothing: a glob that matches no file, a task that declares no sources, a command
// outside mise.
func TestADoubtfulKeyRunsAndRecordsNothing(t *testing.T) {
	for name, spoil := range map[string]func(*Job){
		"a glob that matches nothing": func(j *Job) { j.Task.Sources = append(j.Task.Sources, "ios/**/*") },
		"no sources":                  func(j *Job) { j.Task.Sources = nil },
		"only sources left out":       func(j *Job) { j.Task.Sources = []string{"!plan/**/*"} },
		"no task":                     func(j *Job) { j.Unkeyed = os.ErrNotExist },
	} {
		t.Run(name, func(t *testing.T) {
			var ran []fixture.RunnerCall
			job := makeJob(t, makeRepo(t), makeStore(t), &ran)
			spoil(&job)
			for range 2 {
				if code := job.RunReusing(t.Context(), []string{"go", "vet"}, Options{}); code != 0 {
					t.Fatalf("exit %d", code)
				}
			}
			if len(ran) != 2 {
				t.Errorf("ran %d times; want both runs to run, with nothing recorded", len(ran))
			}
		})
	}
}

// A second run of a key waits for the first, and takes its pass instead of running beside it.
func TestASecondRunOfAKeyWaitsForTheFirstsAnswer(t *testing.T) {
	repo := makeRepo(t)
	store := makeStore(t)
	var mu sync.Mutex
	runs := 0
	started, finish := make(chan struct{}), make(chan struct{})
	out := &syncWriter{waited: make(chan struct{})}
	job := makeJob(t, repo, store, nil)
	job.Out = out
	job.Run = func(context.Context, command.Spec, string, ...string) error {
		mu.Lock()
		runs++
		mu.Unlock()
		close(started)
		<-finish
		return nil
	}
	codes := make(chan int, 2)
	go func() { codes <- job.RunReusing(context.Background(), []string{"go", "vet"}, Options{}) }()
	<-started
	go func() { codes <- job.RunReusing(context.Background(), []string{"go", "vet"}, Options{}) }()
	<-out.waited
	close(finish)
	if a, b := <-codes, <-codes; a != 0 || b != 0 {
		t.Fatalf("exits %d and %d", a, b)
	}
	if runs != 1 {
		t.Errorf("the command ran %d times; want once, the second run taking the first's pass", runs)
	}
}

// syncWriter is a strings.Builder two runs write to at once, which closes waited once a run says it waits.
type syncWriter struct {
	mu     sync.Mutex
	w      strings.Builder
	waited chan struct{}
}

func (s *syncWriter) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if strings.Contains(string(p), "waits for the run of the same inputs") {
		close(s.waited)
	}
	return s.w.Write(p)
}

func writeFile(t *testing.T, root, name, text string) (undo func()) {
	t.Helper()
	path := filepath.Join(root, name)
	old, err := os.ReadFile(path)
	existed := err == nil
	fixture.Write(t, root, map[string]string{name: text})
	return func() {
		if existed {
			fixture.Write(t, root, map[string]string{name: string(old)})
		} else if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
	}
}

func removeFile(t *testing.T, root, name string) (undo func()) {
	t.Helper()
	path := filepath.Join(root, name)
	old, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	return func() { fixture.Write(t, root, map[string]string{name: string(old)}) }
}

// partCommand is the command a task with parts writes, as check:packages-ios runs one xcodebuild test for its packages.
var partCommand = []string{"xcodebuild", "test", "-scheme", "PackageTests"}

// makePartsRepo returns a repository of three packages, a, b and c, and what every part reads (shared/).
func makePartsRepo(t *testing.T) *fixture.Repo {
	r := fixture.NewRepo(t)
	r.Commit("start", map[string]string{"a/a.swift": "a\n", "b/b.swift": "b\n", "c/c.swift": "c\n",
		"shared/tool.go": "package tool\n", "plan/ticket.md": "a\n"})
	return r
}

// makePartsJob returns a job whose task keys parts a, b and c, each over its own package, with shared/ for all three;
// its runs go to ran.
func makePartsJob(t *testing.T, repo *fixture.Repo, store passes.Store, ran *[]fixture.RunnerCall) Job {
	t.Helper()
	job := makeJob(t, repo, store, ran)
	job.Task = mise.Task{Name: "check:x", Dir: job.Root, Sources: []string{"shared/**/*"}}
	for _, name := range []string{"a", "b", "c"} {
		job.Parts = append(job.Parts, Part{
			Task: mise.Task{Name: "x:" + name, Dir: job.Root, Sources: []string{name + "/**/*"}},
			Args: []string{"-only-testing:" + name},
		})
	}
	return job
}

// listPartArgs returns the part arguments each run added to partCommand, one string a run.
func listPartArgs(t *testing.T, ran []fixture.RunnerCall) []string {
	t.Helper()
	var added []string
	for _, call := range ran {
		if !slices.Equal(call.Args[:len(partCommand)], partCommand) {
			t.Fatalf("ran %q; want %q with part arguments after it", call.Args, partCommand)
		}
		added = append(added, strings.Join(call.Args[len(partCommand):], " "))
	}
	return added
}

// A task with parts runs once for every part that missed, each part's arguments added, and records each part's pass:
// an edit to one part's files reruns that part alone, and one to what all share reruns them all, again in one run.
func TestARunTestsOnlyThePartsThatMissed(t *testing.T) {
	repo := makePartsRepo(t)
	var ran []fixture.RunnerCall
	job := makePartsJob(t, repo, makeStore(t), &ran)
	run := func() {
		t.Helper()
		if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 0 {
			t.Fatalf("exit %d", code)
		}
	}
	run()
	run()
	writeFile(t, repo.Dir, "c/c.swift", "c edited\n")
	run()
	writeFile(t, repo.Dir, "shared/tool.go", "package tool // edited\n")
	run()
	writeFile(t, repo.Dir, "plan/ticket.md", "b\n")
	run()
	want := []string{
		"-only-testing:a -only-testing:b -only-testing:c",
		"-only-testing:c",
		"-only-testing:a -only-testing:b -only-testing:c",
	}
	if got := listPartArgs(t, ran); !slices.Equal(got, want) {
		t.Errorf("runs added %q; want %q: the first run, then an edit to c, then one to what all parts share, and "+
			"no run when nothing a part reads changed", got, want)
	}
}

// A part's pass answers in every worktree with the same files, though each run line names its own folder.
func TestAPartsPassAnswersInEveryWorktree(t *testing.T) {
	store := makeStore(t)
	var ran []fixture.RunnerCall
	for range 2 {
		job := makePartsJob(t, makePartsRepo(t), store, &ran)
		args := slices.Concat(partCommand, []string{"-derivedDataPath", filepath.Join(job.Root, ".build/x")})
		if code := job.RunReusing(t.Context(), args, Options{}); code != 0 {
			t.Fatalf("exit %d", code)
		}
	}
	if len(ran) != 1 {
		t.Errorf("ran %d times; want once, the second worktree reusing the first's passes", len(ran))
	}
}

// A failed run records no part, though some of its parts may have passed: it cannot say which one failed. And a part
// whose files changed while the run ran records nothing, not even for the files it started from, while the others
// record their passes.
func TestOnlyAPassedRunRecordsItsUnchangedParts(t *testing.T) {
	repo := makePartsRepo(t)
	var ran []fixture.RunnerCall
	job := makePartsJob(t, repo, makeStore(t), &ran)
	fake := job.Run
	job.Run = func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		_ = fake(ctx, spec, name, args...)
		return command.Run(ctx, command.Spec{}, "sh", "-c", "exit 65")
	}
	if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 65 {
		t.Fatalf("exit %d; want the command's 65", code)
	}
	job.Run = func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		writeFile(t, repo.Dir, "b/b.swift", "b saved mid-run\n")
		return fake(ctx, spec, name, args...)
	}
	if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	repo.RunGit("checkout", "--", "b/b.swift")
	job.Run = fake
	if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	want := []string{
		"-only-testing:a -only-testing:b -only-testing:c",
		"-only-testing:a -only-testing:b -only-testing:c",
		"-only-testing:b",
	}
	if got := listPartArgs(t, ran); !slices.Equal(got, want) {
		t.Errorf("runs added %q; want %q: all again after the failure, then b alone, its files back as the run "+
			"edited mid-run started from", got, want)
	}
}

// A part with doubt in its key runs every time and records nothing, while the others reuse their passes: a glob of its
// that matches nothing, a task that declares no sources, a task mise could not read.
func TestADoubtfulPartRunsAndRecordsNothing(t *testing.T) {
	for name, spoil := range map[string]func(*Part){
		"a glob that matches nothing": func(p *Part) { p.Task.Sources = append(p.Task.Sources, "ios/**/*") },
		"no sources":                  func(p *Part) { p.Task.Sources = nil },
		"only sources left out":       func(p *Part) { p.Task.Sources = []string{"!plan/**/*"} },
		"no task":                     func(p *Part) { p.Unkeyed = os.ErrNotExist },
	} {
		t.Run(name, func(t *testing.T) {
			var ran []fixture.RunnerCall
			job := makePartsJob(t, makePartsRepo(t), makeStore(t), &ran)
			spoil(&job.Parts[1])
			for range 2 {
				if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 0 {
					t.Fatalf("exit %d", code)
				}
			}
			want := []string{"-only-testing:a -only-testing:b -only-testing:c", "-only-testing:b"}
			if got := listPartArgs(t, ran); !slices.Equal(got, want) {
				t.Errorf("runs added %q; want %q", got, want)
			}
		})
	}
}

// With reuse off, as the gate runs, and with no task to key, the command runs as the task writes it, with no part's
// arguments: every part at once, whatever passes the store holds.
func TestOffRunsThePartsCommandAsWritten(t *testing.T) {
	for name, spoil := range map[string]func(*Job){
		"reuse off": func(j *Job) { j.Off = true },
		"no task":   func(j *Job) { j.Unkeyed = os.ErrNotExist },
	} {
		t.Run(name, func(t *testing.T) {
			var ran []fixture.RunnerCall
			job := makePartsJob(t, makePartsRepo(t), makeStore(t), &ran)
			if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 0 {
				t.Fatalf("exit %d", code)
			}
			spoil(&job)
			for range 2 {
				if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 0 {
					t.Fatalf("exit %d", code)
				}
			}
			want := []string{"-only-testing:a -only-testing:b -only-testing:c", "", ""}
			if got := listPartArgs(t, ran); !slices.Equal(got, want) {
				t.Errorf("runs added %q; want %q: the command as written, every run", got, want)
			}
		})
	}
}

// A run takes the locks of the parts it tests alone: a part a pass answers is not waited for, though a run of its
// inputs elsewhere holds its key.
func TestARunWaitsForNoPartAPassAnswers(t *testing.T) {
	repo := makePartsRepo(t)
	store := makeStore(t)
	var ran []fixture.RunnerCall
	job := makePartsJob(t, repo, store, &ran)
	if code := job.RunReusing(t.Context(), partCommand, Options{}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	key, err := job.hashPartKey(partCommand, "", job.Parts[0])
	if err != nil {
		t.Fatal(err)
	}
	held, err := store.Join(key, "another worktree's run of a", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = held.Release() }()
	writeFile(t, repo.Dir, "c/c.swift", "c edited\n")
	codes := make(chan int, 1)
	go func() { codes <- job.RunReusing(context.Background(), partCommand, Options{}) }()
	select {
	case code := <-codes:
		if code != 0 {
			t.Fatalf("exit %d", code)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("the run of c waited for the lock of a, whose pass answers it")
	}
	if got := listPartArgs(t, ran); len(got) != 2 || got[1] != "-only-testing:c" {
		t.Errorf("runs added %q; want c alone after the first", got)
	}
}

// Two parts of one key, as two flags naming one part give, take its lock once, and the run goes on.
func TestTwoPartsOfOneKeyRun(t *testing.T) {
	var ran []fixture.RunnerCall
	job := makePartsJob(t, makePartsRepo(t), makeStore(t), &ran)
	job.Parts[1] = job.Parts[0]
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	if code := job.RunReusing(ctx, partCommand, Options{}); code != 0 || ctx.Err() != nil {
		t.Fatalf("exit %d, %v", code, ctx.Err())
	}
	if want := []string{"-only-testing:a -only-testing:a -only-testing:c"}; !slices.Equal(listPartArgs(t, ran), want) {
		t.Errorf("runs added %q; want %q", listPartArgs(t, ran), want)
	}
}

// A dry run says each part's key and what it would run, and runs nothing.
func TestADryRunSaysWhatWouldRun(t *testing.T) {
	var ran []fixture.RunnerCall
	job := makePartsJob(t, makePartsRepo(t), makeStore(t), &ran)
	var out strings.Builder
	job.Out = &out
	if code := job.RunReusing(t.Context(), partCommand, Options{DryRun: true}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	if len(ran) != 0 {
		t.Errorf("a dry run ran %q", ran)
	}
	for _, want := range []string{"x:a's key is", "x:c's key is", "run: xcodebuild test -scheme PackageTests " +
		"-only-testing:a -only-testing:b -only-testing:c"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("said %q; want %q in it", out.String(), want)
		}
	}
}

// A second run of the same parts waits for the first, and takes its passes instead of running beside it.
func TestASecondRunOfTheSamePartsWaitsForTheFirstsAnswer(t *testing.T) {
	repo := makePartsRepo(t)
	store := makeStore(t)
	var mu sync.Mutex
	runs := 0
	started, finish := make(chan struct{}), make(chan struct{})
	out := &syncWriter{waited: make(chan struct{})}
	job := makePartsJob(t, repo, store, nil)
	job.Out = out
	job.Run = func(context.Context, command.Spec, string, ...string) error {
		mu.Lock()
		runs++
		mu.Unlock()
		close(started)
		<-finish
		return nil
	}
	codes := make(chan int, 2)
	go func() { codes <- job.RunReusing(context.Background(), partCommand, Options{}) }()
	<-started
	go func() { codes <- job.RunReusing(context.Background(), partCommand, Options{}) }()
	<-out.waited
	close(finish)
	if a, b := <-codes, <-codes; a != 0 || b != 0 {
		t.Fatalf("exits %d and %d", a, b)
	}
	if runs != 1 {
		t.Errorf("the command ran %d times; want once, the second run taking the first's passes", runs)
	}
}
