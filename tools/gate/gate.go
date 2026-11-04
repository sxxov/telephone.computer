package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/steps"
)

// Options are the gate's flags.
type Options struct{ DryRun, Verbose, Merge, Yes bool }

// Gate is one repository's gate.
type Gate struct {
	// Repo is any checkout of the repository; Tree is the gate's own worktree; Lock is the machine-wide lock file.
	Repo, Tree, Lock string
	// Base is the branch the gate builds on and merges into.
	Base  string
	Steps []steps.Step
	Out   io.Writer
}

// Run gates branches and returns the exit code: 0 when every step passed (and, with -merge -yes, Base moved), 1 when
// a step failed, a branch did not apply or Base moved meanwhile, 2 when the gate could not run.
func (g Gate) Run(branches []string, opts Options) int {
	if len(branches) == 0 {
		current, err := git.Output(g.Repo, "rev-parse", "--abbrev-ref", "HEAD")
		if err != nil {
			return g.fail(err)
		}
		branches, opts.Merge = []string{current}, false
	}
	if opts.DryRun {
		g.say("gate: take %s, build %s from %s plus %s, and run:\n%s", g.Lock, g.Tree, g.Base,
			strings.Join(branches, ", "), steps.Describe(g.Steps))
		if opts.Merge {
			g.say("gate: then fast-forward %s to the tree if every step passed and -yes was given\n", g.Base)
		}
		return 0
	}
	held, err := lock.Acquire(g.Lock, lock.Holder(), func(holder string) {
		g.say("gate: waiting for the machine lock, held by %s\n", holder)
	})
	if err != nil {
		return g.fail(err)
	}
	code := g.run(branches, opts)
	if err := held.Release(); err != nil {
		g.say("gate: releasing the lock: %v\n", err)
	}
	return code
}

// run gates branches under the lock. Its red or green line says how long the gate took, from the lock to the verdict,
// so the time spent waiting for another gate does not count: RFC 9.1's p90 rule reads that number.
func (g Gate) run(branches []string, opts Options) int {
	start := time.Now()
	base, err := git.Output(g.Repo, "rev-parse", "--verify", g.Base+"^{commit}")
	if err != nil {
		return g.fail(err)
	}
	if err := g.prepare(base); err != nil {
		return g.fail(err)
	}
	applied, rejected := g.apply(base, branches)
	if len(applied) == 0 {
		g.say("gate: no branch applies onto %s; nothing gated\n", g.Base)
		return 1
	}
	tip, err := git.Output(g.Tree, "rev-parse", "HEAD")
	if err != nil {
		return g.fail(err)
	}
	g.say("gate: %s at %.12s plus %s: tree at %.12s\n", g.Base, base, strings.Join(applied, ", "), tip)
	// mise in the tree reads the tree's config alone and trusts it: the tree's parent is the git folder.
	if !steps.Passed(steps.Run(g.Tree, mise.Isolated(g.Tree), g.Steps, g.Out, opts.Verbose)) {
		g.say("gate: red in %s; nothing merged\n", steps.Since(start))
		return 1
	}
	g.say("gate: green in %s\n", steps.Since(start))
	code := g.merge(base, tip, applied, opts)
	if len(rejected) > 0 {
		g.say("gate: left out, rebase onto %s and gate again: %s\n", g.Base, strings.Join(rejected, ", "))
		code = max(code, 1)
	}
	return code
}

// prepare puts the gate's tree at base, creating it on first use, and clears what an earlier run left.
func (g Gate) prepare(base string) error {
	if _, err := os.Stat(g.Tree); errors.Is(err, os.ErrNotExist) {
		if err := git.Run(g.Repo, "worktree", "prune"); err != nil {
			return err
		}
		return git.Run(g.Repo, "worktree", "add", "--detach", g.Tree, base)
	}
	for _, args := range [][]string{
		{"cherry-pick", "--quit"}, // a run that died mid-pick leaves the sequencer; --quit forgets it, or does nothing
		{"checkout", "--detach", "--force", base},
		{"clean", "-ffd", "--quiet"}, // ignored files stay: they are build caches
	} {
		if err := git.Run(g.Tree, args...); err != nil {
			return err
		}
	}
	return nil
}

// apply rebases each branch's own commits onto the tree, in order, and leaves out a branch that does not apply.
func (g Gate) apply(base string, branches []string) (applied, rejected []string) {
	for _, branch := range branches {
		if err := g.pick(base, branch); err != nil {
			g.say("gate: %s does not apply: %v\n", branch, err)
			rejected = append(rejected, branch)
			continue
		}
		applied = append(applied, branch)
	}
	return applied, rejected
}

// pick puts branch's commits since it forked from base onto the tree, or leaves the tree as it was. A branch that
// already sits on the tree fast-forwards, so its commits merge with the hashes its author reported; any other is
// cherry-picked.
func (g Gate) pick(base, branch string) error {
	fork, err := git.Output(g.Repo, "merge-base", base, branch)
	if err != nil {
		return err
	}
	if count, err := git.Output(g.Repo, "rev-list", "--count", fork+".."+branch); err != nil || count == "0" {
		return errors.Join(err, fmt.Errorf("no commit beyond %s", g.Base))
	}
	head, err := git.Output(g.Tree, "rev-parse", "HEAD")
	if err != nil {
		return err
	}
	if head == fork {
		return git.Run(g.Tree, "merge", "--ff-only", "--quiet", branch)
	}
	if err := git.Run(g.Tree, "cherry-pick", "--empty=drop", "--allow-empty", fork+".."+branch); err != nil {
		return errors.Join(err, git.Run(g.Tree, "cherry-pick", "--abort")) // back to the tree before this branch
	}
	return nil
}

// merge fast-forwards Base from base to tip when opts ask and allow it, refusing if Base moved during the gate.
func (g Gate) merge(base, tip string, applied []string, opts Options) int {
	if !opts.Merge {
		return 0
	}
	if !opts.Yes {
		g.say("gate: would fast-forward %s %.12s -> %.12s; add -yes to merge\n", g.Base, base, tip)
		return 0
	}
	if err := g.fastForward(base, tip); err != nil {
		g.say("gate: not merged: %v\n", err)
		return 1
	}
	g.say("gate: merged %s into %s: %.12s -> %.12s\n", strings.Join(applied, ", "), g.Base, base, tip)
	return 0
}

func (g Gate) fastForward(base, tip string) error {
	now, err := git.Output(g.Repo, "rev-parse", "--verify", g.Base+"^{commit}")
	if err != nil {
		return err
	}
	if now != base {
		return fmt.Errorf("%s moved to %.12s during the gate; gate again", g.Base, now)
	}
	checkout, err := g.checkedOut()
	if err != nil {
		return err
	}
	if checkout == "" { // no worktree has Base checked out: compare and swap the ref
		return git.Run(g.Repo, "update-ref", "refs/heads/"+g.Base, tip, base)
	}
	// git refuses, and changes nothing, if the checkout's own changes would be overwritten.
	return git.Run(checkout, "merge", "--ff-only", "--quiet", tip)
}

// checkedOut returns the worktree that has Base checked out, or "".
func (g Gate) checkedOut() (string, error) {
	list, err := git.Output(g.Repo, "worktree", "list", "--porcelain")
	if err != nil {
		return "", err
	}
	path := ""
	for line := range strings.SplitSeq(list, "\n") {
		if p, ok := strings.CutPrefix(line, "worktree "); ok {
			path = p
		}
		if line == "branch refs/heads/"+g.Base {
			return path, nil
		}
	}
	return "", nil
}

func (g Gate) say(format string, args ...any) { _, _ = fmt.Fprintf(g.Out, format, args...) }

func (g Gate) fail(err error) int {
	g.say("gate: %v\n", err)
	return 2
}
