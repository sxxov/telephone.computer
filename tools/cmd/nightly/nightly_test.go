package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/steps"
)

// The nightly runs what RFC 9.1 puts there: -race, iOS L3, L5 and L6, each a task, which holds its stop for hung tests.
func TestStepsAreTheNightlyTiers(t *testing.T) {
	var all strings.Builder
	for _, step := range Steps {
		all.WriteString(step.Name + " " + step.Task + " " + strings.Join(step.Args, " ") + "\n")
		if step.Task == "" {
			t.Errorf("step %s is not a task", step.Name)
		}
	}
	for _, want := range []string{"test:race", "test:ios-l3", "test:l5", "test:ios-l6", "test:android-l6", "test:ios-journey", "test:android-journey"} {
		if !strings.Contains(all.String(), want) {
			t.Errorf("the nightly lacks %s:\n%s", want, all.String())
		}
	}
}

func TestMissingApplicationJourneyIsNotAGreenNight(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	commit := repo.Commit("app", map[string]string{"app": "one"})
	var out strings.Builder
	night := Nightly{Dir: repo.Dir, Lock: filepath.Join(t.TempDir(), lock.File), Out: &out, Steps: []steps.Step{
		{Name: "binding", Args: []string{"true"}}, {Name: "app", Task: "test:missing-journey"},
	}}
	if code := night.Run(false, false); code != 1 || !strings.Contains(out.String(), commit) ||
		!strings.Contains(out.String(), "not implemented") || !strings.Contains(out.String(), "passing") {
		t.Fatalf("exit %d; want incomplete evidence at %s:\n%s", code, commit, out.String())
	}
}

func TestAnAppChangedDuringTheNightCannotProveTheCommit(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("app", map[string]string{"app": "one"})
	var out strings.Builder
	night := Nightly{Dir: repo.Dir, Lock: filepath.Join(t.TempDir(), lock.File), Out: &out, Steps: []steps.Step{
		{Name: "app", Check: func(dir string) error {
			fixture.Write(t, dir, map[string]string{"app": "two"})
			return nil
		}},
	}}
	if code := night.Run(false, false); code == 0 || strings.Contains(out.String(), "passing") {
		t.Fatalf("exit %d; credited a moving tree:\n%s", code, out.String())
	}
}

func TestDryRunTakesNoLock(t *testing.T) {
	var out strings.Builder
	n := Nightly{Dir: t.TempDir(), Lock: filepath.Join(t.TempDir(), lock.File), Steps: Steps, Out: &out}
	if code := n.Run(true, false); code != 0 {
		t.Fatalf("exit %d", code)
	}
	if _, err := os.Stat(n.Lock); !errors.Is(err, os.ErrNotExist) || !strings.Contains(out.String(), "test:l5") {
		t.Fatalf("dry run took the lock or hid the steps (%v):\n%s", err, out.String())
	}
}

func TestRedStepFailsTheNight(t *testing.T) {
	repo := fixture.NewRepo(t)
	repo.Commit("app", map[string]string{"app": "one"})
	var out strings.Builder
	n := Nightly{Dir: repo.Dir, Lock: filepath.Join(t.TempDir(), lock.File), Out: &out, Steps: []steps.Step{
		{Name: "race", Args: []string{"sh", "-c", "echo 'DATA RACE'; exit 1"}},
		{Name: "after", Args: []string{"true"}},
	}}
	if code := n.Run(false, false); code != 1 || !strings.Contains(out.String(), "DATA RACE") ||
		!strings.Contains(out.String(), "ok       after") {
		t.Fatalf("exit %d; want 1 with every step run:\n%s", code, out.String())
	}
}

// A nightly waits for a gate that holds the machine lock.
func TestWaitsForTheGate(t *testing.T) {
	repo := fixture.NewRepo(t)
	repo.Commit("app", map[string]string{"app": "one"})
	path := filepath.Join(t.TempDir(), lock.File)
	gate, err := lock.Acquire(path, "gate", nil)
	if err != nil {
		t.Fatal(err)
	}
	out := &sink.Writer{}
	ran := make(chan struct{}, 1)
	n := Nightly{Dir: repo.Dir, Lock: path, Out: out, Steps: []steps.Step{{Name: "pass", Check: func(string) error {
		ran <- struct{}{}
		return nil
	}}}}
	done := make(chan int)
	go func() { done <- n.Run(false, false) }()
	sink.Await(t, out, "waiting for the machine lock, held by gate") // the nightly found the lock held and is blocked on it
	select {
	case <-ran:
		t.Fatal("the nightly ran a step while the gate held the lock")
	default:
	}
	if err := gate.Release(); err != nil {
		t.Fatal(err)
	}
	if code := <-done; code != 0 || len(ran) != 1 {
		t.Fatalf("exit %d, %d steps run:\n%s", code, len(ran), out.String())
	}
}
