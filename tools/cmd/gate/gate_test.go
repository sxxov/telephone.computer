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
	"time"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/steps"
)

// makeRepo makes a repository with main checked out and one commit.
func makeRepo(t *testing.T) *fixture.Repo {
	t.Helper()
	r := fixture.NewRepo(t)
	commit(r, "a.txt", "one\n")
	return r
}

func commit(r *fixture.Repo, name, content string) string {
	return r.Commit("Change "+name, map[string]string{name: content})
}

// addBranch makes name from main with one commit writing file, and leaves main checked out.
func addBranch(r *fixture.Repo, name, file, content string) {
	r.RunGit("switch", "--quiet", "--create", name, "main")
	commit(r, file, content)
	r.RunGit("switch", "--quiet", "main")
}

// makeGate makes a Gate of the repository in dir, with one heavy slot of its own and no disk floor.
func makeGate(dir string, out *strings.Builder, stepList ...steps.Step) Gate {
	return Gate{
		Repo: dir,
		Tree: filepath.Join(dir, ".git", "gate-tree"),
		Lock: filepath.Join(dir, ".git", "gate.lock"),
		Slots: lock.HeavySlots{Dir: filepath.Join(dir, ".git", "heavy"), Count: 1, Free: lock.CountFree,
			Poll: 10 * time.Millisecond},
		Base:  "main",
		Steps: stepList,
		Out:   out,
	}
}

func makePassingStep(name string) steps.Step { return steps.Step{Name: name, Args: []string{"true"}} }

// The gate runs every tier it guards through the tier's task: check (the generated clients' tests among it,
// tools/lint/tasks/tasks_test.go), then check:test's tests uncached beside Android L3. It runs them with mise run,
// which fails on a task the tree lacks, where a Task step would skip it. It starts go only through tasks, whose go test
// runs stop a hung test.
func TestStepsRunEveryTierThroughItsTask(t *testing.T) {
	t.Parallel()
	var run [][]string
	for _, step := range ListSteps() {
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
// fixture.FindOutside), names the tasks the step would run.
func TestTheTiersStepRunsNothingCheckRan(t *testing.T) {
	t.Parallel()
	fixture.FindOutside(t, "mise.toml")
	i := slices.IndexFunc(ListSteps(), func(step steps.Step) bool { return slices.Contains(step.Args, "check:test") })
	if i < 0 {
		t.Fatal("no step runs check:test")
	}
	tiers := ListSteps()[i].Args
	var stderr strings.Builder
	spec := command.Spec{Dir: fixture.FindRepositoryRoot(t), Stderr: &stderr}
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
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
	addBranch(r, "two", "c.txt", "c\n")
	var out strings.Builder
	saw := steps.Step{Name: "tree holds both", Check: func(tree string) error {
		for _, name := range []string{"b.txt", "c.txt"} {
			if _, err := os.Stat(filepath.Join(tree, name)); err != nil {
				return err
			}
		}
		return nil
	}}
	if code := makeGate(r.Dir, &out, makePassingStep("check"), saw).Run([]string{"one", "two"}, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d; want 0:\n%s", code, out.String())
	}
	if !matchVerdict("green", "").MatchString(out.String()) {
		t.Errorf("output does not say green and how long the gate took:\n%s", out.String())
	}
	if got := r.RunGit("log", "--format=%s", "main"); got != "Change c.txt\nChange b.txt\nChange a.txt" {
		t.Fatalf("main's log = %q; want both branches on top, in order", got)
	}
	if r.RunGit("rev-parse", "main~1") != r.RunGit("rev-parse", "one") {
		t.Fatal("the first branch, already on main, did not keep its commit's hash")
	}
	if _, err := os.Stat(filepath.Join(r.Dir, "c.txt")); err != nil {
		t.Fatalf("main's checkout did not move with main: %v", err)
	}
}

func TestRedMergesNothing(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	before := r.RunGit("rev-parse", "main")
	addBranch(r, "one", "b.txt", "b\n")
	var out strings.Builder
	fails := steps.Step{Name: "tests", Args: []string{"sh", "-c", "echo 'a test failed'; exit 1"}}
	if code := makeGate(r.Dir, &out, fails, makePassingStep("lint")).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 1 {
		t.Fatalf("exit %d; want 1:\n%s", code, out.String())
	}
	if after := r.RunGit("rev-parse", "main"); after != before {
		t.Fatalf("main moved to %s on a red gate", after)
	}
	for _, want := range []string{"FAILED   tests", "a test failed", "ok       lint"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("output lacks %q:\n%s", want, out.String())
		}
	}
	if !matchVerdict("red", "; nothing merged").MatchString(out.String()) {
		t.Errorf("output does not say red, how long the gate took and that nothing merged:\n%s", out.String())
	}
}

// matchVerdict matches the gate's red or green line, which says how long the gate took, as a duration prints.
func matchVerdict(colour, rest string) *regexp.Regexp {
	return regexp.MustCompile(`(?m)^gate: ` + colour + ` in (\d+m)?[\d.]+m?s` + regexp.QuoteMeta(rest) + `$`)
}

func TestMergeWithoutYesSaysWhatItWouldDo(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	before := r.RunGit("rev-parse", "main")
	addBranch(r, "one", "b.txt", "b\n")
	var out strings.Builder
	if code := makeGate(r.Dir, &out, makePassingStep("check")).Run([]string{"one"}, Options{Merge: true}); code != 0 {
		t.Fatalf("exit %d; want 0:\n%s", code, out.String())
	}
	if after := r.RunGit("rev-parse", "main"); after != before || !strings.Contains(out.String(), "add -yes to merge") {
		t.Fatalf("main %s -> %s; output:\n%s", before, after, out.String())
	}
}

func TestDryRunTouchesNothing(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	g := makeGate(r.Dir, &strings.Builder{}, makePassingStep("check"))
	var out strings.Builder
	g.Out = &out
	if code := g.Run([]string{"one"}, Options{DryRun: true, Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	for _, path := range []string{g.Tree, g.Lock, g.Slots.Dir} {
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
	r := makeRepo(t)
	addBranch(r, "clash", "a.txt", "two\n")
	addBranch(r, "fine", "b.txt", "b\n")
	commit(r, "a.txt", "three\n") // main changed a.txt since clash forked
	var out strings.Builder
	code := makeGate(r.Dir, &out, makePassingStep("check")).Run([]string{"clash", "fine"}, Options{Merge: true, Yes: true})
	if code != 1 || !strings.Contains(out.String(), "left out, rebase onto main and gate again: clash") {
		t.Fatalf("exit %d; want 1 naming clash:\n%s", code, out.String())
	}
	if got := r.RunGit("log", "-1", "--format=%s", "main"); got != "Change b.txt" {
		t.Fatalf("main's tip = %q; want the branch that applied merged", got)
	}
}

func TestMainMovingDuringTheGateBlocksTheMerge(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
	var out strings.Builder
	race := steps.Step{Name: "someone merges meanwhile", Check: func(string) error {
		r.Commit("Meanwhile", nil)
		return nil
	}}
	if code := makeGate(r.Dir, &out, race).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 1 {
		t.Fatalf("exit %d; want 1:\n%s", code, out.String())
	}
	if got := r.RunGit("log", "-1", "--format=%s", "main"); got != "Meanwhile" || !strings.Contains(out.String(), "moved") {
		t.Fatalf("main's tip = %q; output:\n%s", got, out.String())
	}
}

func TestMergesWhenBaseIsNotCheckedOut(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
	r.RunGit("switch", "--quiet", "one")
	var out strings.Builder
	if code := makeGate(r.Dir, &out, makePassingStep("check")).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if r.RunGit("rev-parse", "main") != r.RunGit("rev-parse", "one") {
		t.Fatalf("main did not move to one's commit:\n%s", out.String())
	}
}

// A step that writes into the tree, as the go command does to a go.work.sum it completes, turns the gate red.
func TestStepThatWritesFailsTheGate(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
	r.RunGit("switch", "--quiet", "one")
	writes := steps.Step{Name: "writes", Check: func(tree string) error {
		if err := os.WriteFile(filepath.Join(tree, "go.work.sum"), []byte("sum\n"), 0o644); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(tree, "a.txt"), []byte("changed\n"), 0o644)
	}}
	var out strings.Builder
	code := makeGate(r.Dir, &out, writes, steps.Step{Name: "tree unchanged", Check: git.CheckClean}).Run(nil, Options{})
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
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
	g := makeGate(r.Dir, &strings.Builder{}, steps.Step{Name: "litter", Check: func(tree string) error {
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
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
	before := r.RunGit("rev-parse", "main")
	r.RunGit("switch", "--quiet", "one")
	var out strings.Builder
	if code := makeGate(r.Dir, &out, makePassingStep("check")).Run(nil, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if after := r.RunGit("rev-parse", "main"); after != before || !strings.Contains(out.String(), "plus one") {
		t.Fatalf("main %s -> %s; output:\n%s", before, after, out.String())
	}
}

// Two gates started together queue on the machine lock: the second waits, naming the first, until the first is done.
func TestTwoGatesQueue(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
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
	waiting := &sink.Writer{}
	codes := make(chan int, 2)
	go func() { codes <- makeGate(r.Dir, &first, hold).Run([]string{"one"}, Options{}) }()
	<-entered // the first gate holds the lock and sits in its step
	later := makeGate(r.Dir, nil, hold)
	later.Out = waiting
	go func() { codes <- later.Run([]string{"one"}, Options{}) }()
	sink.Await(t, waiting, "waiting for the machine lock, held by pid") // the second is blocked on the lock
	close(release)
	if a, b := <-codes, <-codes; a != 0 || b != 0 || overlapped.Load() != 0 {
		t.Fatalf("codes %d %d, %d overlaps:\n%s\n%s", a, b, overlapped.Load(), first.String(), waiting.String())
	}
}

// The gate waits for a heavy slot, saying who holds it, and runs its steps in it: a heavy task a step runs finds the
// slot in its environment (lock.SlotVar), and so takes no second one.
func TestTheGateRunsItsStepsInAHeavySlot(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	addBranch(r, "one", "b.txt", "b\n")
	slot := filepath.Join(r.Dir, ".git", "heavy", "slot-0.lock")
	g := makeGate(r.Dir, nil, steps.Step{Name: "in the slot", Args: []string{
		"sh", "-c", `test "$` + lock.SlotVar + `" = "` + slot + `"`,
	}})
	builder, err := g.Slots.Take(t.Context(), "a builder's gradle", nil)
	if err != nil {
		t.Fatal(err)
	}
	waiting := &sink.Writer{}
	g.Out = waiting
	code := make(chan int)
	go func() { code <- g.Run([]string{"one"}, Options{}) }()
	sink.Await(t, waiting, "gate: waiting for a slot: all 1 held, by a builder's gradle")
	if err := builder.Release(); err != nil {
		t.Fatal(err)
	}
	if got := <-code; got != 0 {
		t.Fatalf("exit %d; want the step to find its slot:\n%s", got, waiting.String())
	}
}

// findWorktree checks out branch in a worktree of r's in a folder of its own, and returns the folder as git names it,
// through no symbolic link.
func findWorktree(t *testing.T, r *fixture.Repo, branch string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), branch)
	r.RunGit("worktree", "add", "--quiet", path, branch)
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		t.Fatal(err)
	}
	return real
}

// A merge removes the worktree of each branch it merged, build output and all, and says so. A branch merged without
// -yes, or not merged at all, keeps its worktree.
func TestAMergeRemovesTheMergedBranchesWorktrees(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	commit(r, ".gitignore", ".build/\n")
	addBranch(r, "one", "b.txt", "b\n")
	addBranch(r, "two", "c.txt", "c\n")
	one, two := findWorktree(t, r, "one"), findWorktree(t, r, "two")
	fixture.Write(t, one, map[string]string{".build/core/core.aar": "built"})
	var out strings.Builder
	if code := makeGate(r.Dir, &out, makePassingStep("check")).Run([]string{"two"}, Options{Merge: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if _, err := os.Stat(two); err != nil {
		t.Fatalf("a merge without -yes removed two's worktree: %v", err)
	}
	out.Reset()
	if code := makeGate(r.Dir, &out, makePassingStep("check")).Run([]string{"one"}, Options{Merge: true, Yes: true}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if _, err := os.Stat(one); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("one's worktree is still there after one merged: %v\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), "gate: removed "+one+", where one was\n") {
		t.Errorf("the gate did not say it removed one's worktree:\n%s", out.String())
	}
	if list := r.RunGit("worktree", "list", "--porcelain"); strings.Contains(list, "branch refs/heads/one") {
		t.Errorf("git still lists one's worktree:\n%s", list)
	}
	if _, err := os.Stat(two); err != nil {
		t.Errorf("merging one removed two's worktree: %v", err)
	}
}

// A merge keeps a merged branch's worktree that is still in use, and says why: one git has locked, as Claude Code
// locks a running agent's; one with work not committed; one whose branch moved on during the gate; and the main
// checkout.
func TestAMergeKeepsTheWorktreesInUse(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	for _, name := range []string{"locked", "dirty", "moved", "main-checkout"} {
		addBranch(r, name, name+".txt", name+"\n")
	}
	locked, dirty, moved := findWorktree(t, r, "locked"), findWorktree(t, r, "dirty"), findWorktree(t, r, "moved")
	r.RunGit("worktree", "lock", "--reason", "claude agent a1 (pid 1)", locked)
	fixture.Write(t, dirty, map[string]string{"notes.txt": "not committed"})
	r.RunGit("switch", "--quiet", "main-checkout")
	movesOn := steps.Step{Name: "the author commits meanwhile", Check: func(string) error {
		r.RunGit("-C", moved, "commit", "--quiet", "--allow-empty", "--message", "More")
		return nil
	}}
	var out strings.Builder
	code := makeGate(r.Dir, &out, movesOn).Run([]string{"locked", "dirty", "moved", "main-checkout"},
		Options{Merge: true, Yes: true})
	if code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	for _, path := range []string{locked, dirty, moved} {
		if _, err := os.Stat(path); err != nil {
			t.Errorf("the gate removed %s, which is in use: %v", path, err)
		}
	}
	for _, want := range []string{
		"gate: kept " + locked + ", on locked: git has it locked: claude agent a1 (pid 1)\n",
		"gate: kept " + dirty + ", on dirty: ",
		"gate: kept " + moved + ", on moved: its branch moved since the gate took it\n",
		", on main-checkout: it is the main checkout\n",
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("the gate did not say %q:\n%s", want, out.String())
		}
	}
}
