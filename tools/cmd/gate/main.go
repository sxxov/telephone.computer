// Command gate is the merge gate (RFC 9.1, 10.2). It takes the machine-wide lock, so two gates queue instead of
// racing, and one of the machine's heavy slots (tools/cmd/heavy), which its steps run in. Then it builds a tree of main
// with the named branches' commits rebased onto it, one after another, and runs the gate's steps there. With -merge
// -yes, and only when every step passed, it fast-forwards main to that tree in the same command, and removes the
// merged branches' worktrees with their build output, keeping one still in use. With no branch it gates the current
// branch, and never merges.
//
//	gate [-dry-run] [-verbose] [-merge] [-yes] [-base main] [branches...]
//
// The tree is a worktree of its own, in the repository's git folder, reused from run to run. A branch whose commits do
// not apply is left out and named, and the gate exits non-zero.
package main

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/steps"
)

// ListSteps returns the gate's: the per-commit check, the generated clients' tests among it, and the baselines'
// shrink-only rule. Then two tiers at once, since neither writes where the other reads or writes: check's Go tests
// again, uncached, with check:test's stop for hung tests, and Android L3 (test:android-l3: Roborazzi compares every
// feature module's previews with its snapshots). mise runs them side by side, each to its end even when the other
// fails, keeps each one's output together, and fails on a task the tree lacks, so a missing tier fails the gate. It
// runs neither one's dependencies, such as check:test's check:buf, which check ran. Last, the tree must be as
// committed: what a step wrote belongs in the commit.
func ListSteps(base string) []steps.Step {
	return []steps.Step{
		{Name: "check", Args: []string{"mise", "run", "check"}},
		{Name: "baselines only shrink", Check: ShrinkOnly(base)},
		{Name: "Go tests uncached and Android L3, at once", Args: []string{
			"mise", "run", "--skip-deps", "--continue-on-error", "--output", "keep-order", "check:test", "-count=1", ":::",
			"test:android-l3",
		}},
		{Name: "tree unchanged", Check: CheckClean},
	}
}

func main() {
	var opts Options
	flag.BoolVar(&opts.DryRun, "dry-run", false, "print the plan: lock, tree, branches and steps, and run nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "print every step's output, not only a failed step's")
	flag.BoolVar(&opts.Merge, "merge", false, "fast-forward main to the gated tree when every step passes (needs -yes)")
	flag.BoolVar(&opts.Yes, "yes", false, "with -merge, really merge; without it the gate says what it would merge")
	base := flag.String("base", "main", "the branch the gate builds on and merges into")
	flag.Parse()
	gitDir, err := git.FindCommonDir(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "gate:", err)
		os.Exit(2)
	}
	gate := Gate{
		Repo:  ".",
		Tree:  filepath.Join(gitDir, "gate-tree"),
		Lock:  filepath.Join(gitDir, lock.File),
		Slots: lock.FindMachineSlots(gitDir),
		Base:  *base,
		Steps: ListSteps(*base),
		Out:   os.Stdout,
	}
	os.Exit(gate.Run(flag.Args(), opts))
}
