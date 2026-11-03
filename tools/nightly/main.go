// Command nightly is the nightly run (RFC 9.1, 10): the Go workspace's tests under -race, iOS L3, L5 and L6, in this
// checkout and under the gate's machine lock, so it never runs beside a gate. Nothing schedules it: the delivery lead
// or the owner starts it. A tier whose task does not exist yet is skipped and named; its owner adds the task.
//
//	nightly [-dry-run] [-verbose] [-yes]
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/steps"
)

// Steps are the nightly's, in RFC 9.1's order of cost.
var Steps = []steps.Step{
	{Name: "Go tests under -race", Args: []string{"mise", "exec", "--", "go", "test", "-race", "-count=1", "work"}},
	{Name: "iOS L3 snapshots and accessibility", Task: "test:ios-l3"},
	{Name: "L5 system", Task: "test:l5"},
	{Name: "iOS L6 device journeys", Task: "test:ios-l6"},
	{Name: "Android L6 device journeys", Task: "test:android-l6"},
}

// Nightly is one checkout's nightly run.
type Nightly struct {
	Dir, Lock string
	Steps     []steps.Step
	Out       io.Writer
}

// Run runs every step under the lock and returns 0 when all that ran passed, 1 when one failed, 2 when it could not
// run.
func (n Nightly) Run(dryRun, verbose bool) int {
	if dryRun {
		_, _ = fmt.Fprintf(n.Out, "nightly: take %s and run in %s:\n%s", n.Lock, n.Dir, steps.Describe(n.Steps))
		return 0
	}
	held, err := lock.Acquire(n.Lock, lock.Holder(), func(holder string) {
		_, _ = fmt.Fprintf(n.Out, "nightly: waiting for the machine lock, held by %s\n", holder)
	})
	if err != nil {
		_, _ = fmt.Fprintln(n.Out, "nightly:", err)
		return 2
	}
	code := 0
	if !steps.Passed(steps.Run(n.Dir, nil, n.Steps, n.Out, verbose)) {
		_, _ = fmt.Fprintln(n.Out, "nightly: red")
		code = 1
	}
	if err := held.Release(); err != nil {
		_, _ = fmt.Fprintln(n.Out, "nightly: releasing the lock:", err)
	}
	return code
}

func main() {
	dryRun := flag.Bool("dry-run", false, "print the lock and the steps, and run nothing")
	verbose := flag.Bool("verbose", false, "print every step's output, not only a failed step's")
	flag.Bool("yes", false, "accepted for the tools' common contract; the nightly never prompts")
	flag.Parse()
	out, err := exec.Command("git", "rev-parse", "--path-format=absolute", "--git-common-dir").Output()
	if err != nil {
		fmt.Fprintln(os.Stderr, "nightly: finding the git folder:", err)
		os.Exit(2)
	}
	nightly := Nightly{
		Dir:   ".",
		Lock:  filepath.Join(strings.TrimSpace(string(out)), lock.File),
		Steps: Steps,
		Out:   os.Stdout,
	}
	os.Exit(nightly.Run(*dryRun, *verbose))
}
