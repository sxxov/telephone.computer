package main

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/mise"
)

// Part is one share of a task's run that keeps a pass of its own, as each iOS package's tests do inside one xcodebuild
// test: a task that holds the part's sources, whose files key the part with the task's own, and the arguments the run
// adds to the command when the part has no pass, such as -only-testing:MediaTests.
type Part struct {
	Task mise.Task
	Args []string
	// Unkeyed is why the part has no key, such as a task mise could not read: it runs, and records nothing.
	Unkeyed error
}

// PartFlag is one -part flag as written, name=arg,arg: the task that holds the part's sources, and its arguments.
type PartFlag struct {
	Name string
	Args []string
}

// parsePartFlag reads one -part flag's value.
func parsePartFlag(value string) (PartFlag, error) {
	name, args, ok := strings.Cut(value, "=")
	if !ok || name == "" || args == "" {
		return PartFlag{}, fmt.Errorf("-part %q: write task=arg[,arg...], the task holding the part's sources and "+
			"the arguments its run adds", value)
	}
	return PartFlag{Name: name, Args: strings.Split(args, ",")}, nil
}

// partRun is a part's state in one run: its key, or why it has none; and once taken, its key's lock.
type partRun struct {
	Part
	key  string
	err  error
	held *lock.Lock
}

// runParts runs args once for the parts no pass answers, each one's arguments added in the order of j.Parts, and
// returns the exit code as RunReusing does. A part with a pass is reused; one with doubt in its key runs and records
// nothing. The run records a pass for each part that ran, and only when the whole run passed: a failing run cannot say
// which part failed. With no task to key, args runs as written, every part with it.
func (j Job) runParts(ctx context.Context, args []string, opts Options) int {
	if j.Unkeyed != nil {
		j.say("reuse: running %s with no pass to reuse or record: %v\n", j.Task.Name, j.Unkeyed)
		if opts.DryRun {
			return 0
		}
		return j.runCommand(ctx, args)
	}
	runs := make([]*partRun, len(j.Parts))
	for i, part := range j.Parts {
		runs[i] = &partRun{Part: part}
		runs[i].key, runs[i].err = j.hashPartKey(args, opts.Base, part)
	}
	pending := j.answerParts(runs, opts)
	if len(pending) == 0 {
		return 0
	}
	if opts.DryRun {
		j.say("reuse: run: %s\n", command.FormatLine(addPartArgs(args, pending)...))
		return 0
	}
	defer j.releaseParts(pending)
	if !j.joinParts(ctx, pending) {
		return j.runCommand(ctx, addPartArgs(args, pending))
	}
	if pending = j.dropAnswered(pending); len(pending) == 0 {
		return 0
	}
	code := j.runCommand(ctx, addPartArgs(args, pending))
	if code != 0 || ctx.Err() != nil {
		return code
	}
	for _, run := range pending {
		if run.err != nil {
			continue
		}
		after, err := j.hashPartKey(args, opts.Base, run.Part)
		switch {
		case err != nil:
			j.say("reuse: no pass recorded for %s: %v\n", run.Task.Name, err)
		case after != run.key:
			j.say("reuse: no pass recorded for %s: its inputs changed while it ran\n", run.Task.Name)
		default:
			if err := j.Store.Record(run.key, run.Task.Name); err != nil {
				j.say("reuse: recording %s's pass: %v\n", run.Task.Name, err)
			}
		}
	}
	if err := j.Store.Prune(); err != nil {
		j.say("reuse: %v\n", err)
	}
	return code
}

// answerParts says how each part stands, and returns those no pass answers: missed, or in doubt.
func (j Job) answerParts(runs []*partRun, opts Options) []*partRun {
	for _, run := range runs {
		switch {
		case run.err != nil:
			j.say("reuse: running %s with no pass to reuse or record: %v\n", run.Task.Name, run.err)
		case opts.DryRun || opts.Verbose:
			j.say("reuse: %s's key is %s\n", run.Task.Name, run.key)
		}
	}
	return j.dropAnswered(runs)
}

// dropAnswered returns the parts no pass answers, saying which ones it reused: the store may have gained a pass since
// the last look, from a run of the same inputs this one waited for.
func (j Job) dropAnswered(runs []*partRun) []*partRun {
	var pending []*partRun
	for _, run := range runs {
		if run.err == nil {
			if pass, ok := j.Store.Find(run.key); ok {
				j.sayReused(run.Task.Name, pass)
				continue
			}
		}
		pending = append(pending, run)
	}
	return pending
}

// joinParts takes the lock of each keyed part's key, for the parts this run tests alone, so a run that tests only
// Media waits for no run of DesignSystem's inputs. It takes them in key order, so two runs that share parts never hold
// one each while waiting for the other's, and reports whether it took them all. A run of the same inputs elsewhere is waited
// for, as RunReusing waits for one. Two parts of one key, as two flags naming one part would give, take its lock once:
// a second take would wait on the first for ever.
func (j Job) joinParts(ctx context.Context, runs []*partRun) bool {
	keyed := slices.DeleteFunc(slices.Clone(runs), func(run *partRun) bool { return run.err != nil })
	slices.SortFunc(keyed, func(a, b *partRun) int { return strings.Compare(a.key, b.key) })
	for i, run := range keyed {
		if ctx.Err() != nil {
			return false
		}
		if i > 0 && keyed[i-1].key == run.key {
			continue
		}
		held, err := j.Store.Join(run.key, lock.DescribeCommandHolder([]string{run.Task.Name}), func(holder string) {
			j.say("reuse: %s waits for the run of the same inputs by %s\n", run.Task.Name, holder)
		})
		if err != nil {
			j.say("reuse: running %s with no pass to reuse or record: %v\n", run.Task.Name, err)
			run.err = err
			return false
		}
		run.held = held
	}
	return true
}

// releaseParts releases every lock joinParts took.
func (j Job) releaseParts(runs []*partRun) {
	for _, run := range runs {
		if run.held == nil {
			continue
		}
		if err := run.held.Release(); err != nil {
			j.say("reuse: releasing %s: %v\n", run.held.Path, err)
		}
	}
}

// addPartArgs returns args with each pending part's arguments after it.
func addPartArgs(args []string, pending []*partRun) []string {
	added := slices.Clone(args)
	for _, run := range pending {
		added = append(added, run.Args...)
	}
	return added
}
