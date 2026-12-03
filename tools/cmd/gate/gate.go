package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/steps"
)

// Options are the gate's flags.
type Options struct{ DryRun, Verbose, Merge, Yes bool }

type Gate struct {
	// Repo is any checkout of the repository; Tree is the gate's own worktree; Lock is the machine-wide lock file.
	Repo, Tree, Lock string
	// Slots are the machine's heavy slots: the gate takes one, and its steps run in it.
	Slots lock.HeavySlots
	// Base is the branch the gate builds on and merges into.
	Base  string
	Steps []steps.Step
	Out   io.Writer
}

// Run gates branches and returns the exit code: 0 when every step passed (and, with -merge -yes, Base moved), 1 when
// a step failed, a branch did not apply or Base moved meanwhile, 2 when the gate could not run.
func (g Gate) Run(branches []string, opts Options) int {
	if len(branches) == 0 {
		current, err := git.RunOutput(g.Repo, "rev-parse", "--abbrev-ref", "HEAD")
		if err != nil {
			return g.fail(err)
		}
		branches, opts.Merge = []string{current}, false
	}
	if opts.DryRun {
		g.say("gate: take %s and a slot in %s, build %s from %s plus %s, and run:\n%s", g.Lock, g.Slots.Dir, g.Tree,
			g.Base, strings.Join(branches, ", "), steps.Describe(g.Steps))
		if opts.Merge {
			g.say("gate: then fast-forward %s to the tree if every step passed and -yes was given, and remove the "+
				"merged branches' worktrees\n", g.Base)
		}
		return 0
	}
	held, err := lock.Acquire(g.Lock, lock.DescribeHolder(), func(holder string) {
		g.say("gate: waiting for the machine lock, held by %s\n", holder)
	})
	if err != nil {
		return g.fail(err)
	}
	// The gate catches no signal: one ends it where it waits, and the kernel drops its lock.
	slot, err := g.Slots.Take(context.Background(), lock.DescribeHolder(), func(reason string) {
		g.say("gate: waiting for %s\n", reason)
	})
	if err != nil {
		code := g.fail(err)
		if err := held.Release(); err != nil {
			g.say("gate: releasing the lock: %v\n", err)
		}
		return code
	}
	code := g.runInSlot(branches, opts, slot.Path)
	for _, l := range []*lock.Lock{slot, held} {
		if err := l.Release(); err != nil {
			g.say("gate: releasing %s: %v\n", l.Path, err)
		}
	}
	return code
}

// runInSlot gates branches under the lock, its steps in slot. Its red or green line says how long the gate took, from
// the slot to the verdict, so the time spent waiting for another gate or a slot does not count: RFC 9.1's p90 rule
// reads that number.
func (g Gate) runInSlot(branches []string, opts Options, slot string) int {
	start := time.Now()
	base, err := git.ResolveCommitHash(g.Repo, g.Base)
	if err != nil {
		return g.fail(err)
	}
	if err := g.prepareTree(base); err != nil {
		return g.fail(err)
	}
	tips, rejected := g.applyBranches(base, branches)
	if len(tips) == 0 {
		g.say("gate: no branch applies onto %s; nothing gated\n", g.Base)
		return 1
	}
	applied := make([]string, 0, len(tips))
	for _, branch := range branches {
		if _, ok := tips[branch]; ok {
			applied = append(applied, branch)
		}
	}
	tip, err := git.ResolveCommitHash(g.Tree, "HEAD")
	if err != nil {
		return g.fail(err)
	}
	g.say("gate: %s at %s plus %s: tree at %s\n", g.Base, git.FormatCommitLabel(base), strings.Join(applied, ", "), git.FormatCommitLabel(tip))
	// mise in the tree reads the tree's config alone and trusts it: the tree's parent is the git folder. Each heavy
	// task the steps run finds the gate's slot in the environment, and runs in it.
	env := append(mise.MakeIsolated(g.Tree), lock.SlotVar+"="+slot)
	if !steps.HasPassed(steps.Run(g.Tree, env, g.Steps, g.Out, opts.Verbose)) {
		g.say("gate: red in %s; nothing merged\n", steps.MeasureSince(start))
		return 1
	}
	g.say("gate: green in %s\n", steps.MeasureSince(start))
	code := g.mergeTip(base, tip, applied, opts)
	if code == 0 && opts.Merge && opts.Yes {
		g.removeMerged(tips)
	}
	if len(rejected) > 0 {
		g.say("gate: left out, rebase onto %s and gate again: %s\n", g.Base, strings.Join(rejected, ", "))
		code = max(code, 1)
	}
	return code
}

// prepareTree puts the gate's tree at base, creating it on first use, and clears what an earlier run left.
func (g Gate) prepareTree(base string) error {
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

// applyBranches rebases each branch's own commits onto the tree, in order, and leaves out a branch that does not apply.
// tips are the commit each applied branch was at when the gate took it.
func (g Gate) applyBranches(base string, branches []string) (tips map[string]string, rejected []string) {
	tips = map[string]string{}
	for _, branch := range branches {
		tip, err := git.ResolveCommitHash(g.Repo, branch)
		if err == nil {
			err = g.pickCommits(base, tip)
		}
		if err != nil {
			g.say("gate: %s does not apply: %v\n", branch, err)
			rejected = append(rejected, branch)
			continue
		}
		tips[branch] = tip
	}
	return tips, rejected
}

// pickCommits puts the commits since tip forked from base onto the tree, or leaves the tree as it was. A branch that
// already sits on the tree fast-forwards, so its commits merge with the hashes its author reported; any other is
// cherry-picked.
func (g Gate) pickCommits(base, tip string) error {
	fork, err := git.RunOutput(g.Repo, "merge-base", base, tip)
	if err != nil {
		return err
	}
	if count, err := git.RunOutput(g.Repo, "rev-list", "--count", fork+".."+tip); err != nil || count == "0" {
		return errors.Join(err, fmt.Errorf("no commit beyond %s", g.Base))
	}
	head, err := git.ResolveCommitHash(g.Tree, "HEAD")
	if err != nil {
		return err
	}
	if head == fork {
		return git.Run(g.Tree, "merge", "--ff-only", "--quiet", tip)
	}
	if err := git.Run(g.Tree, "cherry-pick", "--empty=drop", "--allow-empty", fork+".."+tip); err != nil {
		return errors.Join(err, git.Run(g.Tree, "cherry-pick", "--abort")) // back to the tree before this branch
	}
	return nil
}

// mergeTip fast-forwards Base from base to tip when opts ask and allow it, refusing if Base moved during the gate.
func (g Gate) mergeTip(base, tip string, applied []string, opts Options) int {
	if !opts.Merge {
		return 0
	}
	if !opts.Yes {
		g.say("gate: would fast-forward %s %s -> %s; add -yes to merge\n", g.Base, git.FormatCommitLabel(base), git.FormatCommitLabel(tip))
		return 0
	}
	if err := g.mergeFastForward(base, tip); err != nil {
		g.say("gate: not merged: %v\n", err)
		return 1
	}
	g.say("gate: merged %s into %s: %s -> %s\n", strings.Join(applied, ", "), g.Base, git.FormatCommitLabel(base), git.FormatCommitLabel(tip))
	return 0
}

func (g Gate) mergeFastForward(base, tip string) error {
	now, err := git.ResolveCommitHash(g.Repo, g.Base)
	if err != nil {
		return err
	}
	if now != base {
		return fmt.Errorf("%s moved to %s during the gate; gate again", g.Base, git.FormatCommitLabel(now))
	}
	trees, err := g.listWorktrees()
	if err != nil {
		return err
	}
	for _, tree := range trees {
		if tree.Branch == g.Base {
			// git refuses, and changes nothing, if the checkout's own changes would be overwritten.
			return git.Run(tree.Path, "merge", "--ff-only", "--quiet", tip)
		}
	}
	// No worktree has Base checked out: compare and swap the ref.
	return git.Run(g.Repo, "update-ref", "refs/heads/"+g.Base, tip, base)
}

// removeMerged removes the worktree of each branch the gate merged, build output and all, so a merge leaves none
// behind. tips are the commit each branch was at when the gate took it. It keeps, and says why, the main checkout
// and the one the gate runs from; one git has locked, as Claude Code locks a running agent's; one whose branch moved
// since the gate took it; and one with changes not committed, which git worktree remove refuses.
func (g Gate) removeMerged(tips map[string]string) {
	trees, err := g.listWorktrees()
	if err != nil {
		g.say("gate: listing the worktrees to remove: %v\n", err)
		return
	}
	here, err := git.RunOutput(g.Repo, "rev-parse", "--show-toplevel")
	if err != nil {
		g.say("gate: finding the checkout the gate runs from: %v\n", err)
		return
	}
	for i, tree := range trees {
		tip, merged := tips[tree.Branch]
		if !merged {
			continue
		}
		why := ""
		switch {
		case i == 0:
			why = "it is the main checkout"
		case isSame(tree.Path, here):
			why = "the gate runs from it"
		case tree.Locked != "":
			why = "git has it locked: " + tree.Locked
		}
		if why == "" {
			if now, err := git.ResolveCommitHash(g.Repo, "refs/heads/"+tree.Branch); err != nil || now != tip {
				why = "its branch moved since the gate took it"
			}
		}
		if why == "" {
			if err := git.Run(g.Repo, "worktree", "remove", tree.Path); err != nil {
				why = err.Error()
			}
		}
		if why != "" {
			g.say("gate: kept %s, on %s: %s\n", tree.Path, tree.Branch, why)
			continue
		}
		g.say("gate: removed %s, where %s was\n", tree.Path, tree.Branch)
	}
}

// worktree is one of the repository's worktrees as git worktree list --porcelain lists it: its folder, the branch it
// has checked out ("" when detached), and why git has it locked ("" when it is not; "locked" when no reason was given).
type worktree struct{ Path, Branch, Locked string }

// listWorktrees lists the repository's worktrees, the main checkout first.
func (g Gate) listWorktrees() ([]worktree, error) {
	list, err := git.RunOutput(g.Repo, "worktree", "list", "--porcelain")
	if err != nil {
		return nil, err
	}
	var trees []worktree
	for line := range strings.SplitSeq(list, "\n") {
		if path, ok := strings.CutPrefix(line, "worktree "); ok {
			trees = append(trees, worktree{Path: path})
			continue
		}
		if len(trees) == 0 {
			continue
		}
		tree := &trees[len(trees)-1]
		if branch, ok := strings.CutPrefix(line, "branch refs/heads/"); ok {
			tree.Branch = branch
		}
		if line == "locked" {
			tree.Locked = "locked"
		} else if reason, ok := strings.CutPrefix(line, "locked "); ok {
			tree.Locked = reason
		}
	}
	return trees, nil
}

// isSame reports whether two paths name one folder, through any symbolic link either takes.
func isSame(a, b string) bool {
	ra, errA := filepath.EvalSymlinks(a)
	rb, errB := filepath.EvalSymlinks(b)
	return errA == nil && errB == nil && ra == rb
}

func (g Gate) say(format string, args ...any) { _, _ = fmt.Fprintf(g.Out, format, args...) }

func (g Gate) fail(err error) int {
	g.say("gate: %v\n", err)
	return 2
}
