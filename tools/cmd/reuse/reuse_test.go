package main

import (
	"context"
	"os"
	"path/filepath"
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
