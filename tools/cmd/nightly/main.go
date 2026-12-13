// Command nightly is the nightly run (RFC 9.1, 10): the Go workspace's tests under -race, iOS L3, L5 and L6, in this
// checkout and under the gate's machine lock, so it never runs beside a gate. Nothing schedules it: the delivery lead
// or the owner starts it.
//
//	nightly [-dry-run] [-verbose] [-yes]
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/steps"
)

// Steps are the nightly's, in RFC 9.1's order of cost.
var Steps = []steps.Step{
	{Name: "Go tests under -race", Task: "test:race"},
	{Name: "iOS L3 snapshots and accessibility", Task: "test:ios-l3"},
	{Name: "L5 system", Task: "test:l5"},
	{Name: "iOS L6 binding and platform", Task: "test:ios-l6"},
	{Name: "Android L6 binding", Task: "test:android-l6"},
	{Name: "iOS L6 replay application journey", Task: "test:ios-journey"},
	{Name: "Android L6 replay application journey", Task: "test:android-journey"},
}

// Nightly is one checkout's nightly run.
type Nightly struct {
	Dir, Lock string
	Steps     []steps.Step
	Out       io.Writer
}

func (n Nightly) Run(dryRun, verbose bool) int {
	if dryRun {
		_, _ = fmt.Fprintf(n.Out, "nightly: take %s and run in %s:\n%s", n.Lock, n.Dir, steps.Describe(n.Steps))
		return 0
	}
	held, err := lock.Acquire(n.Lock, lock.DescribeHolder(), func(holder string) {
		_, _ = fmt.Fprintf(n.Out, "nightly: waiting for the machine lock, held by %s\n", holder)
	})
	if err != nil {
		_, _ = fmt.Fprintln(n.Out, "nightly:", err)
		return 2
	}
	code := n.runLocked(verbose)
	if err := held.Release(); err != nil {
		_, _ = fmt.Fprintln(n.Out, "nightly: releasing the lock:", err)
		return 2
	}
	return code
}

func (night Nightly) runLocked(verbose bool) int {
	commit, err := git.ReadCleanCommit(night.Dir)
	if err != nil {
		_, _ = fmt.Fprintln(night.Out, "nightly: need a clean checkout:", err)
		return 2
	}
	results := steps.Run(night.Dir, nil, night.Steps, night.Out, verbose)
	after, err := git.ReadCleanCommit(night.Dir)
	if err != nil || after != commit {
		_, _ = fmt.Fprintln(night.Out, "nightly: checkout changed, no evidence for", commit, err)
		return 2
	}
	code := 0
	for _, result := range results {
		status := "passing"
		switch {
		case result.Err != nil:
			status, code = "failing", 1
		case result.Skipped:
			status, code = "not implemented", 1
		}
		if _, err := fmt.Fprintf(night.Out, "evidence %s | %s | %s | %s\n", commit, result.Step.Name, status, result.Took); err != nil {
			return 2
		}
	}
	return code
}

func main() {
	dryRun := flag.Bool("dry-run", false, "print the lock and the steps, and run nothing")
	verbose := flag.Bool("verbose", false, "print every step's output, not only a failed step's")
	flag.Bool("yes", false, "accepted for the tools' common contract; the nightly never prompts")
	flag.Parse()
	gitDir, err := git.FindCommonDir("")
	if err != nil {
		fmt.Fprintln(os.Stderr, "nightly: finding the git folder:", err)
		os.Exit(2)
	}
	nightly := Nightly{
		Dir:   ".",
		Lock:  filepath.Join(gitDir, lock.File),
		Steps: Steps,
		Out:   os.Stdout,
	}
	os.Exit(nightly.Run(*dryRun, *verbose))
}
