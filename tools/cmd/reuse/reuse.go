package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"time"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/passes"
)

// Options are reuse's flags.
type Options struct {
	DryRun, Verbose bool
	// Base is the branch whose merge base's copy of the task's inputs the key holds too, for a task that reads them
	// there, as check:buf's breaking check reads the schema the branch started from.
	Base string
	// Parts are the -part flags, as written; main reads each one's task into Job.Parts.
	Parts []passes.PartFlag
}

// Job is one run of a task's command that a pass of the same inputs answers.
type Job struct {
	Store passes.Store
	// Off runs the command and neither reads nor writes the store (passes.OffVar).
	Off bool
	// Root is the repository's folder, and Task the task as mise reads it there.
	Root string
	Task mise.Task
	// Unkeyed is why the job has no task to key, such as a command run outside mise: it runs, and records nothing.
	Unkeyed error
	// Parts, when there are any, are the units a pass answers instead of the task itself (listUnits).
	Parts []Part
	// Env is the environment the command runs in, which the key reads part of.
	Env []string
	// Out takes reuse's own lines, apart from the command's output.
	Out io.Writer
	Run command.Runner
}

// RunReusing runs args unless passes of the same keys answer for them, and returns the exit code: 0 for a pass, reused
// or run, the command's own code when it failed, or 2 when reuse could not run it. It keys each of the job's units
// (listUnits): the task, or each of its parts. A unit with any doubt in its key, such as a file it could not read or a
// glob that matched nothing, runs and records nothing. One run of the command, with the arguments of each unit no pass
// answers, stands for them all. A second run of a key waits for the first, and takes its pass. A unit's pass is
// recorded only when the whole run passed, and only when its inputs are as they were at the start: a failing run
// cannot say which part failed. With reuse off, or no task to key, args runs as written, every part with it.
func (j Job) RunReusing(ctx context.Context, args []string, opts Options) int {
	if len(args) == 0 {
		j.say("reuse: no command; usage: %s\n", usage)
		return 2
	}
	if j.Off || j.Unkeyed != nil {
		switch {
		case j.Off && opts.DryRun:
			j.say("reuse: %s=%s: run, reading and recording no pass: %s\n", passes.OffVar, passes.Off,
				command.FormatLine(args...))
		case !j.Off:
			j.say("reuse: running %s with no pass to reuse or record: %v\n", j.Task.Name, j.Unkeyed)
		}
		if opts.DryRun {
			return 0
		}
		return j.runCommand(ctx, args)
	}
	units := j.listUnits()
	for _, u := range units {
		u.key, u.err = j.hashUnit(args, opts.Base, u)
		switch {
		case u.err != nil:
			j.say("reuse: running %s with no pass to reuse or record: %v\n", u.name, u.err)
		case opts.DryRun || opts.Verbose:
			j.say("reuse: %s's key is %s\n", u.name, u.key)
		}
	}
	pending := j.dropAnswered(units)
	if len(pending) == 0 {
		return 0
	}
	run := addUnitArgs(args, pending)
	if opts.DryRun {
		j.say("reuse: run: %s\n", command.FormatLine(run...))
		return 0
	}
	defer j.releaseUnits(pending)
	if !j.joinUnits(ctx, pending, run) {
		return j.runCommand(ctx, run)
	}
	if pending = j.dropAnswered(pending); len(pending) == 0 {
		return 0
	}
	code := j.runCommand(ctx, addUnitArgs(args, pending))
	if code != 0 || ctx.Err() != nil {
		return code
	}
	for _, u := range pending {
		if u.err != nil {
			continue
		}
		after, err := j.hashUnit(args, opts.Base, u)
		switch {
		case err != nil:
			j.say("reuse: no pass recorded for %s: %v\n", u.name, err)
		case after != u.key:
			j.say("reuse: no pass recorded for %s: its inputs changed while it ran\n", u.name)
		default:
			if err := j.Store.Record(u.key, u.name); err != nil {
				j.say("reuse: recording %s's pass: %v\n", u.name, err)
			}
		}
	}
	if err := j.Store.Prune(); err != nil {
		j.say("reuse: %v\n", err)
	}
	return code
}

// unit is what one pass answers: the job's task, or one of its parts. Its state in one run is its key, or why it has
// none, and once taken, its key's lock.
type unit struct {
	name string
	// part is the part it is, or nil for the task itself.
	part *Part
	key  string
	err  error
	held *lock.Lock
}

// listUnits returns the units the job's run answers for: each of its parts, or the task itself when it has none.
func (j Job) listUnits() []*unit {
	if len(j.Parts) == 0 {
		return []*unit{{name: j.Task.Name}}
	}
	units := make([]*unit, len(j.Parts))
	for i := range j.Parts {
		units[i] = &unit{name: j.Parts[i].Task.Name, part: &j.Parts[i]}
	}
	return units
}

// hashUnit returns u's key: the task's (hashKey), or a part's (hashPartKey).
func (j Job) hashUnit(args []string, base string, u *unit) (string, error) {
	if u.part == nil {
		return j.hashKey(args, base)
	}
	return j.hashPartKey(args, base, *u.part)
}

// dropAnswered returns the units no pass answers, saying which ones it reused: the store may have gained a pass since
// the last look, from a run of the same inputs this one waited for.
func (j Job) dropAnswered(units []*unit) []*unit {
	var pending []*unit
	for _, u := range units {
		if u.err == nil {
			if pass, ok := j.Store.Find(u.key); ok {
				j.sayReused(u.name, pass)
				continue
			}
		}
		pending = append(pending, u)
	}
	return pending
}

// joinUnits takes the lock of each keyed unit's key, for the units this run tests alone, so a run of Media's inputs
// waits for no run of DesignSystem's, and reports whether it took them all. It takes them in key order, so two runs
// that share units never hold one each while waiting for the other's, and a key two units share once: a second take
// would wait on the first for ever. A run of the same inputs elsewhere is waited for, and run, the command this run
// would run, says what holds the lock.
func (j Job) joinUnits(ctx context.Context, pending []*unit, run []string) bool {
	keyed := slices.DeleteFunc(slices.Clone(pending), func(u *unit) bool { return u.err != nil })
	slices.SortFunc(keyed, func(a, b *unit) int { return strings.Compare(a.key, b.key) })
	for i, u := range keyed {
		if ctx.Err() != nil {
			return false
		}
		if i > 0 && keyed[i-1].key == u.key {
			continue
		}
		held, err := j.Store.Join(u.key, lock.DescribeCommandHolder(run), func(holder string) {
			j.say("reuse: %s waits for the run of the same inputs by %s\n", u.name, holder)
		})
		if err != nil {
			j.say("reuse: running %s with no pass to reuse or record: %v\n", u.name, err)
			u.err = err
			return false
		}
		u.held = held
	}
	return true
}

// releaseUnits releases every lock joinUnits took.
func (j Job) releaseUnits(units []*unit) {
	for _, u := range units {
		if u.held == nil {
			continue
		}
		if err := u.held.Release(); err != nil {
			j.say("reuse: releasing %s: %v\n", u.held.Path, err)
		}
	}
}

// addUnitArgs returns args with each pending part's arguments after it; the task itself adds none.
func addUnitArgs(args []string, pending []*unit) []string {
	added := slices.Clone(args)
	for _, u := range pending {
		if u.part != nil {
			added = append(added, u.part.Args...)
		}
	}
	return added
}

// sayReused says that name, a task or a part, reused pass.
func (j Job) sayReused(name string, pass passes.Pass) {
	j.say("reuse: %s reused the pass of %s from %s\n", name, pass.Key[:12], pass.Time.Local().Format(time.DateTime))
}

// runCommand runs args with reuse's input and output, and returns its exit code as heavy does: 128 plus the number of
// a signal that stopped reuse, which passes it on.
func (j Job) runCommand(ctx context.Context, args []string) int {
	spec := command.Spec{Stdin: os.Stdin, Stdout: os.Stdout, Stderr: os.Stderr}
	err := j.Run(ctx, spec, args[0], args[1:]...)
	if code, ok := command.ReadStoppedExit(ctx); ok {
		return code
	}
	var failed *command.Error
	switch {
	case err == nil:
		return 0
	case errors.As(err, &failed) && failed.ReadExitCode() >= 0:
		return failed.ReadExitCode()
	default:
		j.say("reuse: %v\n", err)
		return 2
	}
}

func (j Job) say(format string, args ...any) { _, _ = fmt.Fprintf(j.Out, format, args...) }
