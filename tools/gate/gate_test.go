package main

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"telephone.computer/shared/logtest"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/steps"
)

// repo makes a repository with main checked out and one commit.
func repo(t *testing.T) *fixture.Repo {
	t.Helper()
	r := fixture.NewRepo(t)
	commit(r, "a.txt", "one\n")
	return r
}

func commit(r *fixture.Repo, name, content string) string {
	return r.Commit("Change "+name, map[string]string{name: content})
}

// branch makes name from main with one commit writing file, and leaves main checked out.
func branch(r *fixture.Repo, name, file, content string) {
	r.Git("switch", "--quiet", "--create", name, "main")
	commit(r, file, content)
	r.Git("switch", "--quiet", "main")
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

// The gate runs every tier it guards through the tier's task: check (the generated clients' tests among it,
// tools/tasks_test.go), then check:test's tests uncached beside Android L3. It runs them with mise run, which fails on
// a task the tree lacks, where a Task step would skip it. It starts go only through tasks, whose go test runs stop a
// hung test.
func TestStepsRunEveryTierThroughItsTask(t *testing.T) {
	t.Parallel()
	var run [][]string
	for _, step := range Steps("main") {
		if slices.Contains(step.Args, "go") {
			t.Errorf("step %s starts go itself: %q", step.Name, step.Args)
		}
		if step.Task != "" {
			t.Errorf("step %s skips %s if the tree lacks it: run it with mise run", step.Name, step.Task)
		}
		run = append(run, step.Args)
	}
	for _, tier := range [][]string{
		{"mise", "run", "check"},
		{
			"mise", "run", "--skip-deps", "--continue-on-error", "--output", "keep-order", "check:test", "-count=1", ":::",
			"test:android-l3",
		},
	} {
		if !slices.ContainsFunc(run, func(args []string) bool { return slices.Equal(args, tier) }) {
			t.Errorf("no step runs %q", tier)
		}
	}
}

// ranTask is a line mise run --dry-run writes for a task it would run: the task's name in brackets, then its command.
var ranTask = regexp.MustCompile(`^\[([^\]]+)\] \$ `)

// The step that reruns the Go tests beside Android L3 runs those two tasks of the repository's alone: none they depend
// on, such as check:test's check:buf, which check ran before it. mise run --dry-run, which reads mise.toml (through
// fixture.Outside), names the tasks the step would run.
func TestTheTiersStepRunsNothingCheckRan(t *testing.T) {
	t.Parallel()
	fixture.Outside(t, "mise.toml")
	i := slices.IndexFunc(Steps("main"), func(step steps.Step) bool { return slices.Contains(step.Args, "check:test") })
	if i < 0 {
		t.Fatal("no step runs check:test")
	}
	tiers := Steps("main")[i].Args
	var stderr strings.Builder
	spec := command.Spec{Dir: fixture.RepositoryRoot(t), Stderr: &stderr}
	if err := command.Run(t.Context(), spec, tiers[0], slices.Insert(tiers[1:], 1, "--dry-run")...); err != nil {
		t.Fatalf("%v: %s", err, stderr.String())
	}
	var ran []string
	for line := range strings.Lines(stderr.String()) {
		if m := ranTask.FindStringSubmatch(line); m != nil {
			ran = append(ran, m[1])
		}
	}
	slices.Sort(ran)
	if want := []string{"check:test", "test:android-l3"}; !slices.Equal(ran, want) {
		t.Errorf("the step would run %q; want %q alone", ran, want)
	}
}

func TestGreenMergesInTheSameCommand(t *testing.T) {
	t.Parallel()
	r := repo(t)
	branch(r, "one", "b.txt", "b\n")
	branch(r, "two", "c.txt", "c\n")
	var out strings.Builder
	saw := steps.Step{Name: "tree holds both", Check: func(tree string) error {
		for _, name := range []string{"b.txt", "c.txt"} {
			if _, err := os.Stat(filepath.Join(tree, name)); err != nil {
				return err
			}
		}
		return nil
	}}
	if code := gate(r.Dir, &out, passes("check"), saw).Run([]string{"one", "two"}, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d; want 0:\n%s", code, out.String())
	}
	if !verdict("green", "").MatchString(out.String()) {
		t.Errorf("output does not say green and how long the gate took:\n%s", out.String())
	}
	if got := r.Git("log", "--format=%s", "main"); got != "Change c.txt\nChange b.txt\nChange a.txt" {
		t.Fatalf("main's log = %q; want both branches on top, in order", got)
	}
	if r.Git("rev-parse", "main~1") != r.Git("rev-parse", "one") {
		t.Fatal("the first branch, already on main, did not keep its commit's hash")
	}
	if _, err := os.Stat(filepath.Join(r.Dir, "c.txt")); err != nil {
		t.Fatalf("main's checkout did not move with main: %v", err)
	}
}

func TestRedMergesNothing(t *testing.T) {
	t.Parallel()
	r := repo(t)
	before := r.Git("rev-parse", "main")
	branch(r, "one", "b.txt", "b\n")
	var out strings.Builder
	fails := steps.Step{Name: "tests", Args: []string{"sh", "-c", "echo 'a test failed'; exit 1"}}
	if code := gate(r.Dir, &out, fails, passes("lint")).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 1 {
		t.Fatalf("exit %d; want 1:\n%s", code, out.String())
	}
	if after := r.Git("rev-parse", "main"); after != before {
		t.Fatalf("main moved to %s on a red gate", after)
	}
	for _, want := range []string{"FAILED   tests", "a test failed", "ok       lint"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("output lacks %q:\n%s", want, out.String())
		}
	}
	if !verdict("red", "; nothing merged").MatchString(out.String()) {
		t.Errorf("output does not say red, how long the gate took and that nothing merged:\n%s", out.String())
	}
}

// verdict matches the gate's red or green line, which says how long the gate took, as a duration prints.
func verdict(colour, rest string) *regexp.Regexp {
	return regexp.MustCompile(`(?m)^gate: ` + colour + ` in (\d+m)?[\d.]+m?s` + regexp.QuoteMeta(rest) + `$`)
}

func TestMergeWithoutYesSaysWhatItWouldDo(t *testing.T) {
	t.Parallel()
	r := repo(t)
	before := r.Git("rev-parse", "main")
	branch(r, "one", "b.txt", "b\n")
	var out strings.Builder
	if code := gate(r.Dir, &out, passes("check")).Run([]string{"one"}, Options{Merge: true}); code != 0 {
		t.Fatalf("exit %d; want 0:\n%s", code, out.String())
	}
	if after := r.Git("rev-parse", "main"); after != before || !strings.Contains(out.String(), "add -yes to merge") {
		t.Fatalf("main %s -> %s; output:\n%s", before, after, out.String())
	}
}

func TestDryRunTouchesNothing(t *testing.T) {
	t.Parallel()
	r := repo(t)
	g := gate(r.Dir, &strings.Builder{}, passes("check"))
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
	t.Parallel()
	r := repo(t)
	branch(r, "clash", "a.txt", "two\n")
	branch(r, "fine", "b.txt", "b\n")
	commit(r, "a.txt", "three\n") // main changed a.txt since clash forked
	var out strings.Builder
	code := gate(r.Dir, &out, passes("check")).Run([]string{"clash", "fine"}, Options{Merge: true, Yes: true})
	if code != 1 || !strings.Contains(out.String(), "left out, rebase onto main and gate again: clash") {
		t.Fatalf("exit %d; want 1 naming clash:\n%s", code, out.String())
	}
	if got := r.Git("log", "-1", "--format=%s", "main"); got != "Change b.txt" {
		t.Fatalf("main's tip = %q; want the branch that applied merged", got)
	}
}

func TestMainMovingDuringTheGateBlocksTheMerge(t *testing.T) {
	t.Parallel()
	r := repo(t)
	branch(r, "one", "b.txt", "b\n")
	var out strings.Builder
	race := steps.Step{Name: "someone merges meanwhile", Check: func(string) error {
		r.Commit("Meanwhile", nil)
		return nil
	}}
	if code := gate(r.Dir, &out, race).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 1 {
		t.Fatalf("exit %d; want 1:\n%s", code, out.String())
	}
	if got := r.Git("log", "-1", "--format=%s", "main"); got != "Meanwhile" || !strings.Contains(out.String(), "moved") {
		t.Fatalf("main's tip = %q; output:\n%s", got, out.String())
	}
}

func TestMergesWhenBaseIsNotCheckedOut(t *testing.T) {
	t.Parallel()
	r := repo(t)
	branch(r, "one", "b.txt", "b\n")
	r.Git("switch", "--quiet", "one")
	var out strings.Builder
	if code := gate(r.Dir, &out, passes("check")).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if r.Git("rev-parse", "main") != r.Git("rev-parse", "one") {
		t.Fatalf("main did not move to one's commit:\n%s", out.String())
	}
}

// A step that writes into the tree, as the go command does to a go.work.sum it completes, turns the gate red.
func TestStepThatWritesFailsTheGate(t *testing.T) {
	t.Parallel()
	r := repo(t)
	branch(r, "one", "b.txt", "b\n")
	r.Git("switch", "--quiet", "one")
	writes := steps.Step{Name: "writes", Check: func(tree string) error {
		if err := os.WriteFile(filepath.Join(tree, "go.work.sum"), []byte("sum\n"), 0o644); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(tree, "a.txt"), []byte("changed\n"), 0o644)
	}}
	var out strings.Builder
	code := gate(r.Dir, &out, writes, steps.Step{Name: "tree unchanged", Check: Unchanged}).Run(nil, Options{})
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
	t.Parallel()
	r := repo(t)
	branch(r, "one", "b.txt", "b\n")
	g := gate(r.Dir, &strings.Builder{}, steps.Step{Name: "litter", Check: func(tree string) error {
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
	t.Parallel()
	r := repo(t)
	branch(r, "one", "b.txt", "b\n")
	before := r.Git("rev-parse", "main")
	r.Git("switch", "--quiet", "one")
	var out strings.Builder
	if code := gate(r.Dir, &out, passes("check")).Run(nil, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if after := r.Git("rev-parse", "main"); after != before || !strings.Contains(out.String(), "plus one") {
		t.Fatalf("main %s -> %s; output:\n%s", before, after, out.String())
	}
}

// Two gates started together queue on the machine lock: the second waits, naming the first, until the first is done.
func TestTwoGatesQueue(t *testing.T) {
	t.Parallel()
	r := repo(t)
	branch(r, "one", "b.txt", "b\n")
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
	waiting := &logtest.Writer{}
	codes := make(chan int, 2)
	go func() { codes <- gate(r.Dir, &first, hold).Run([]string{"one"}, Options{}) }()
	<-entered // the first gate holds the lock and sits in its step
	later := gate(r.Dir, nil, hold)
	later.Out = waiting
	go func() { codes <- later.Run([]string{"one"}, Options{}) }()
	<-waiting.Seen("waiting for the machine lock, held by pid") // the second is blocked on the lock
	close(release)
	if a, b := <-codes, <-codes; a != 0 || b != 0 || overlapped.Load() != 0 {
		t.Fatalf("codes %d %d, %d overlaps:\n%s\n%s", a, b, overlapped.Load(), first.String(), waiting.String())
	}
}
