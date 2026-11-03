package steps_test

import (
	"errors"
	"strings"
	"testing"

	"telephone.computer/tools/internal/steps"
)

func TestRunReportsEveryStep(t *testing.T) {
	var log strings.Builder
	results := steps.Run(t.TempDir(), nil, []steps.Step{
		{Name: "fails", Args: []string{"sh", "-c", "echo broken; exit 3"}},
		{Name: "passes", Args: []string{"true"}},
		{Name: "in process", Check: func(string) error { return errors.New("grew") }},
	}, &log, false)
	if steps.Passed(results) || len(results) != 3 || results[1].Err != nil {
		t.Fatalf("results = %+v; want all three run, the first and last failed", results)
	}
	for _, want := range []string{"FAILED   fails", "broken", "ok       passes", "FAILED   in process", "grew"} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("log lacks %q:\n%s", want, log.String())
		}
	}
}

func TestPassed(t *testing.T) {
	results := steps.Run(t.TempDir(), nil, []steps.Step{{Name: "passes", Args: []string{"true"}}}, &strings.Builder{}, true)
	if !steps.Passed(results) {
		t.Fatalf("results = %+v; want passed", results)
	}
}

func TestDescribe(t *testing.T) {
	got := steps.Describe([]steps.Step{
		{Name: "check", Args: []string{"mise", "run", "check"}},
		{Name: "android", Task: "test:android-l3"},
		{Name: "shrink", Check: func(string) error { return nil }},
	})
	want := "check: mise run check\nandroid: mise run test:android-l3, once the task exists\nshrink: in process\n"
	if got != want {
		t.Fatalf("Describe =\n%s\nwant\n%s", got, want)
	}
}
