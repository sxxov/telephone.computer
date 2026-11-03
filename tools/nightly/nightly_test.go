package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/steps"
)

// The nightly runs what RFC 9.1 puts there: iOS L3, L5, L6 and -race.
func TestStepsAreTheNightlyTiers(t *testing.T) {
	var all strings.Builder
	for _, step := range Steps {
		all.WriteString(step.Name + " " + step.Task + " " + strings.Join(step.Args, " ") + "\n")
	}
	for _, want := range []string{"-race", "test:ios-l3", "test:l5", "test:ios-l6", "test:android-l6"} {
		if !strings.Contains(all.String(), want) {
			t.Errorf("the nightly lacks %s:\n%s", want, all.String())
		}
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
	var out strings.Builder
	n := Nightly{Dir: t.TempDir(), Lock: filepath.Join(t.TempDir(), lock.File), Out: &out, Steps: []steps.Step{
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
	path := filepath.Join(t.TempDir(), lock.File)
	gate, err := lock.Acquire(path, "gate", nil)
	if err != nil {
		t.Fatal(err)
	}
	out := &announcer{phrase: "waiting for the machine lock, held by gate", seen: make(chan struct{})}
	ran := make(chan struct{}, 1)
	n := Nightly{Dir: t.TempDir(), Lock: path, Out: out, Steps: []steps.Step{{Name: "pass", Check: func(string) error {
		ran <- struct{}{}
		return nil
	}}}}
	done := make(chan int)
	go func() { done <- n.Run(false, false) }()
	<-out.seen // the nightly found the lock held and is blocked on it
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

// announcer keeps what is written and closes seen once phrase has appeared.
type announcer struct {
	mu     sync.Mutex
	once   sync.Once
	text   strings.Builder
	phrase string
	seen   chan struct{}
}

func (a *announcer) Write(p []byte) (int, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	n, err := a.text.Write(p)
	if strings.Contains(a.text.String(), a.phrase) {
		a.once.Do(func() { close(a.seen) })
	}
	return n, err
}

func (a *announcer) String() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.text.String()
}
