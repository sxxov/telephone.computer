package steps_test

import (
	"errors"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/passes"
	"telephone.computer/tools/internal/steps"
)

func TestRunReportsEveryStep(t *testing.T) {
	var log strings.Builder
	results := steps.Run(t.TempDir(), nil, []steps.Step{
		{Name: "fails", Args: []string{"sh", "-c", "echo broken; exit 3"}},
		{Name: "passes", Args: []string{"true"}},
		{Name: "in process", Check: func(string) error { return errors.New("grew") }},
	}, &log, false)
	if steps.HasPassed(results) || len(results) != 3 || results[1].Err != nil {
		t.Fatalf("results = %+v; want all three run, the first and last failed", results)
	}
	for _, want := range []string{"FAILED   fails", "broken", "ok       passes", "FAILED   in process", "grew"} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("log lacks %q:\n%s", want, log.String())
		}
	}
}

// A step runs in a tree that is its own repository, so the caller's GIT_DIR, as a git hook exports it, stays out.
func TestStepsLeaveTheCallersRepository(t *testing.T) {
	t.Setenv("GIT_DIR", "/elsewhere/.git")
	var log strings.Builder
	results := steps.Run(t.TempDir(), nil, []steps.Step{
		{Name: "no GIT_DIR", Args: []string{"sh", "-c", `test -z "${GIT_DIR+set}" || { echo "GIT_DIR=$GIT_DIR"; exit 1; }`}},
	}, &log, false)
	if !steps.HasPassed(results) {
		t.Fatalf("the step saw the caller's repository:\n%s", log.String())
	}
}

// The gate's and the nightly's steps run with reuse off, a command step and a task's alike, even when the caller's
// environment switched it on: what guards main stands on no pass a check recorded.
func TestEveryStepRunsWithReuseOff(t *testing.T) {
	t.Setenv(passes.OffVar, "on")
	tree := t.TempDir()
	off := `test "$` + passes.OffVar + `" = ` + passes.Off
	fixture.Write(t, tree, map[string]string{"mise.toml": "[tasks.here]\nrun = '" + off + "'\n"})
	var log strings.Builder
	results := steps.Run(tree, append(mise.MakeIsolated(tree), passes.OffVar+"=on"), []steps.Step{
		{Name: "command", Args: []string{"sh", "-c", off}},
		{Name: "task", Task: "here"},
	}, &log, false)
	if !steps.HasPassed(results) || results[1].Skipped {
		t.Errorf("results = %+v; want both steps to run with %s=%s:\n%s", results, passes.OffVar, passes.Off, log.String())
	}
}

func TestPassed(t *testing.T) {
	results := steps.Run(t.TempDir(), nil, []steps.Step{{Name: "passes", Args: []string{"true"}}}, &strings.Builder{}, true)
	if !steps.HasPassed(results) {
		t.Fatalf("results = %+v; want passed", results)
	}
}

// A task step runs a task the tree defines and skips one it does not; a tree mise cannot read fails it.
func TestTaskSteps(t *testing.T) {
	tree := t.TempDir()
	fixture.Write(t, tree, map[string]string{"mise.toml": "[tasks.here]\nrun = \"echo ran here\"\n"})
	var log strings.Builder
	results := steps.Run(tree, mise.MakeIsolated(tree), []steps.Step{
		{Name: "defined", Task: "here"},
		{Name: "not yet", Task: "later"},
	}, &log, true)
	if !steps.HasPassed(results) || results[0].Skipped || !results[1].Skipped {
		t.Fatalf("results = %+v; want here run and later skipped:\n%s", results, log.String())
	}
	for _, want := range []string{"ok       defined", "ran here", "skipped  not yet: no task later yet"} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("log lacks %q:\n%s", want, log.String())
		}
	}
	fixture.Write(t, tree, map[string]string{"mise.toml": "[tasks.here\n"})
	if results := steps.Run(tree, mise.MakeIsolated(tree), []steps.Step{{Name: "unreadable", Task: "here"}}, &log, false); steps.HasPassed(results) || results[0].Skipped {
		t.Fatalf("results = %+v; want a tree mise cannot read to fail the step", results)
	}
}

func TestDescribe(t *testing.T) {
	got := steps.Describe([]steps.Step{
		{Name: "check", Args: []string{"mise", "run", "check"}},
		{Name: "race", Args: []string{"go", "test", "-race", "-run", "^(TestA|TestB)$", "./..."}},
		{Name: "android", Task: "test:android-l3"},
		{Name: "shrink", Check: func(string) error { return nil }},
	})
	want := "check: mise run check\nrace: go test -race -run '^(TestA|TestB)$' ./...\n" +
		"android: mise run test:android-l3, once the task exists\nshrink: in process\n"
	if got != want {
		t.Fatalf("Describe =\n%s\nwant\n%s", got, want)
	}
}
