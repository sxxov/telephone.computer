package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/steps"
)

// repo makes a repository with main checked out and one commit, isolated from the machine's git configuration.
func repo(t *testing.T) string {
	t.Helper()
	for key, value := range map[string]string{
		"GIT_CONFIG_GLOBAL": os.DevNull, "GIT_CONFIG_NOSYSTEM": "1",
		"GIT_AUTHOR_NAME": "gate", "GIT_AUTHOR_EMAIL": "gate@example.invalid",
		"GIT_COMMITTER_NAME": "gate", "GIT_COMMITTER_EMAIL": "gate@example.invalid",
	} {
		t.Setenv(key, value)
	}
	dir := t.TempDir()
	run(t, dir, "init", "--quiet", "--initial-branch=main")
	commit(t, dir, "a.txt", "one\n")
	return dir
}

func run(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := git.Output(dir, args...)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func commit(t *testing.T, dir, name, content string) string {
	t.Helper()
	fixture.Write(t, dir, map[string]string{name: content})
	run(t, dir, "add", name)
	run(t, dir, "commit", "--quiet", "--allow-empty", "--message", "Change "+name)
	return run(t, dir, "rev-parse", "HEAD")
}

// branch makes name from main with one commit writing file, and leaves main checked out.
func branch(t *testing.T, dir, name, file, content string) {
	t.Helper()
	run(t, dir, "switch", "--quiet", "--create", name, "main")
	commit(t, dir, file, content)
	run(t, dir, "switch", "--quiet", "main")
}

func gate(dir string, out *strings.Builder, stepList ...steps.Step) Gate {
	return Gate{
		Repo:  dir,
		Tree:  filepath.Join(dir, ".git", "gate-tree"),
		Lock:  filepath.Join(dir, ".git", "gate.lock"),
		Base:  "main",
		Steps: stepList,
		Out:   out,
	}
}

func passes(name string) steps.Step { return steps.Step{Name: name, Args: []string{"true"}} }

// The gate's git acts on the folder it runs in, whatever repository the caller's environment names. git rebase --exec
// and git hooks export GIT_DIR; once, a check run that way let a test's git init reach a linked worktree's repository
// and mark it bare.
func TestGitActsOnItsOwnFolder(t *testing.T) {
	outer := repo(t)
	linked := filepath.Join(t.TempDir(), "linked")
	run(t, outer, "worktree", "add", "--quiet", "--detach", linked)
	t.Setenv("GIT_DIR", run(t, linked, "rev-parse", "--absolute-git-dir"))
	inner := t.TempDir()
	run(t, inner, "init", "--quiet")
	got, err := filepath.EvalSymlinks(run(t, inner, "rev-parse", "--absolute-git-dir"))
	if want, _ := filepath.EvalSymlinks(filepath.Join(inner, ".git")); err != nil || got != want {
		t.Errorf("git in %s used %s, %v; want its own %s", inner, got, err, want)
	}
	if bare := run(t, outer, "config", "--get", "core.bare"); bare != "false" {
		t.Errorf("the outer repository's core.bare is %q; want false", bare)
	}
}

func TestGreenMergesInTheSameCommand(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "one", "b.txt", "b\n")
	branch(t, dir, "two", "c.txt", "c\n")
	var out strings.Builder
	saw := steps.Step{Name: "tree holds both", Check: func(tree string) error {
		for _, name := range []string{"b.txt", "c.txt"} {
			if _, err := os.Stat(filepath.Join(tree, name)); err != nil {
				return err
			}
		}
		return nil
	}}
	if code := gate(dir, &out, passes("check"), saw).Run([]string{"one", "two"}, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d; want 0:\n%s", code, out.String())
	}
	if got := run(t, dir, "log", "--format=%s", "main"); got != "Change c.txt\nChange b.txt\nChange a.txt" {
		t.Fatalf("main's log = %q; want both branches on top, in order", got)
	}
	if run(t, dir, "rev-parse", "main~1") != run(t, dir, "rev-parse", "one") {
		t.Fatal("the first branch, already on main, did not keep its commit's hash")
	}
	if _, err := os.Stat(filepath.Join(dir, "c.txt")); err != nil {
		t.Fatalf("main's checkout did not move with main: %v", err)
	}
}

func TestRedMergesNothing(t *testing.T) {
	dir := repo(t)
	before := run(t, dir, "rev-parse", "main")
	branch(t, dir, "one", "b.txt", "b\n")
	var out strings.Builder
	fails := steps.Step{Name: "tests", Args: []string{"sh", "-c", "echo 'a test failed'; exit 1"}}
	if code := gate(dir, &out, fails, passes("lint")).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 1 {
		t.Fatalf("exit %d; want 1:\n%s", code, out.String())
	}
	if after := run(t, dir, "rev-parse", "main"); after != before {
		t.Fatalf("main moved to %s on a red gate", after)
	}
	for _, want := range []string{"FAILED   tests", "a test failed", "ok       lint", "gate: red; nothing merged"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("output lacks %q:\n%s", want, out.String())
		}
	}
}

func TestMergeWithoutYesSaysWhatItWouldDo(t *testing.T) {
	dir := repo(t)
	before := run(t, dir, "rev-parse", "main")
	branch(t, dir, "one", "b.txt", "b\n")
	var out strings.Builder
	if code := gate(dir, &out, passes("check")).Run([]string{"one"}, Options{Merge: true}); code != 0 {
		t.Fatalf("exit %d; want 0:\n%s", code, out.String())
	}
	if after := run(t, dir, "rev-parse", "main"); after != before || !strings.Contains(out.String(), "add -yes to merge") {
		t.Fatalf("main %s -> %s; output:\n%s", before, after, out.String())
	}
}

func TestDryRunTouchesNothing(t *testing.T) {
	dir := repo(t)
	g := gate(dir, &strings.Builder{}, passes("check"))
	var out strings.Builder
	g.Out = &out
	if code := g.Run([]string{"one"}, Options{DryRun: true, Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	for _, path := range []string{g.Tree, g.Lock} {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("dry run made %s", path)
		}
	}
	if !strings.Contains(out.String(), "check: true") {
		t.Errorf("dry run does not list the steps:\n%s", out.String())
	}
}

func TestBranchThatDoesNotApplyIsLeftOut(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "clash", "a.txt", "two\n")
	branch(t, dir, "fine", "b.txt", "b\n")
	commit(t, dir, "a.txt", "three\n") // main changed a.txt since clash forked
	var out strings.Builder
	code := gate(dir, &out, passes("check")).Run([]string{"clash", "fine"}, Options{Merge: true, Yes: true})
	if code != 1 || !strings.Contains(out.String(), "left out, rebase onto main and gate again: clash") {
		t.Fatalf("exit %d; want 1 naming clash:\n%s", code, out.String())
	}
	if got := run(t, dir, "log", "-1", "--format=%s", "main"); got != "Change b.txt" {
		t.Fatalf("main's tip = %q; want the branch that applied merged", got)
	}
}

func TestMainMovingDuringTheGateBlocksTheMerge(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "one", "b.txt", "b\n")
	var out strings.Builder
	race := steps.Step{Name: "someone merges meanwhile", Check: func(string) error {
		_, err := git.Output(dir, "commit", "--quiet", "--allow-empty", "--message", "Meanwhile")
		return err
	}}
	if code := gate(dir, &out, race).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 1 {
		t.Fatalf("exit %d; want 1:\n%s", code, out.String())
	}
	if got := run(t, dir, "log", "-1", "--format=%s", "main"); got != "Meanwhile" || !strings.Contains(out.String(), "moved") {
		t.Fatalf("main's tip = %q; output:\n%s", got, out.String())
	}
}

func TestMergesWhenBaseIsNotCheckedOut(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "one", "b.txt", "b\n")
	run(t, dir, "switch", "--quiet", "one")
	var out strings.Builder
	if code := gate(dir, &out, passes("check")).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if run(t, dir, "rev-parse", "main") != run(t, dir, "rev-parse", "one") {
		t.Fatalf("main did not move to one's commit:\n%s", out.String())
	}
}

// A step that writes into the tree, as the go command does to a go.work.sum it completes, turns the gate red.
func TestStepThatWritesFailsTheGate(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "one", "b.txt", "b\n")
	run(t, dir, "switch", "--quiet", "one")
	writes := steps.Step{Name: "writes", Check: func(tree string) error {
		if err := os.WriteFile(filepath.Join(tree, "go.work.sum"), []byte("sum\n"), 0o644); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(tree, "a.txt"), []byte("changed\n"), 0o644)
	}}
	var out strings.Builder
	code := gate(dir, &out, writes, steps.Step{Name: "tree unchanged", Check: Unchanged}).Run(nil, Options{})
	for _, want := range []string{"FAILED   tree unchanged", "?? go.work.sum", "M a.txt"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("output lacks %q", want)
		}
	}
	if code != 1 {
		t.Fatalf("exit %d; want 1:\n%s", code, out.String())
	}
}

func TestTreeIsReusedAndCleared(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "one", "b.txt", "b\n")
	g := gate(dir, &strings.Builder{}, steps.Step{Name: "litter", Check: func(tree string) error {
		return os.WriteFile(filepath.Join(tree, "litter.txt"), nil, 0o644)
	}})
	for range 2 {
		if code := g.Run([]string{"one"}, Options{}); code != 0 {
			t.Fatalf("exit %d", code)
		}
	}
	g.Steps = []steps.Step{{Name: "clean", Check: func(tree string) error {
		_, err := os.Stat(filepath.Join(tree, "litter.txt"))
		if !errors.Is(err, os.ErrNotExist) {
			return errors.New("the last run's litter is still in the tree")
		}
		return nil
	}}}
	var out strings.Builder
	g.Out = &out
	if code := g.Run([]string{"one"}, Options{}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
}

func TestNoBranchGatesTheCurrentOneAndNeverMerges(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "one", "b.txt", "b\n")
	before := run(t, dir, "rev-parse", "main")
	run(t, dir, "switch", "--quiet", "one")
	var out strings.Builder
	if code := gate(dir, &out, passes("check")).Run(nil, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if after := run(t, dir, "rev-parse", "main"); after != before || !strings.Contains(out.String(), "plus one") {
		t.Fatalf("main %s -> %s; output:\n%s", before, after, out.String())
	}
}

// Two gates started together queue on the machine lock: the second waits, naming the first, until the first is done.
func TestTwoGatesQueue(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "one", "b.txt", "b\n")
	var running, overlapped atomic.Int32
	entered, release := make(chan struct{}, 2), make(chan struct{})
	hold := steps.Step{Name: "hold", Check: func(string) error {
		if running.Add(1) > 1 {
			overlapped.Add(1)
		}
		entered <- struct{}{}
		<-release
		running.Add(-1)
		return nil
	}}
	var first strings.Builder
	waiting := &announcer{out: io.Discard, phrase: "waiting for the machine lock, held by pid", seen: make(chan struct{})}
	codes := make(chan int, 2)
	go func() { codes <- gate(dir, &first, hold).Run([]string{"one"}, Options{}) }()
	<-entered // the first gate holds the lock and sits in its step
	later := gate(dir, nil, hold)
	later.Out = waiting
	go func() { codes <- later.Run([]string{"one"}, Options{}) }()
	<-waiting.seen // the second is blocked on the lock
	close(release)
	if a, b := <-codes, <-codes; a != 0 || b != 0 || overlapped.Load() != 0 {
		t.Fatalf("codes %d %d, %d overlaps:\n%s\n%s", a, b, overlapped.Load(), first.String(), waiting.String())
	}
}

// announcer passes writes to out and closes seen once phrase has appeared.
type announcer struct {
	mu     sync.Mutex
	once   sync.Once
	out    io.Writer
	text   strings.Builder
	phrase string
	seen   chan struct{}
}

func (a *announcer) Write(p []byte) (int, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.text.Write(p)
	if strings.Contains(a.text.String(), a.phrase) {
		a.once.Do(func() { close(a.seen) })
	}
	return a.out.Write(p)
}

func (a *announcer) String() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.text.String()
}
