package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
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
	// Parts, when there are any, key the task's run instead of the task itself: see runParts.
	Parts []Part
	// Env is the environment the command runs in, which the key reads part of.
	Env []string
	// Out takes reuse's own lines, apart from the command's output.
	Out io.Writer
	Run command.Runner
}

// RunReusing runs args unless a pass of the same key answers for them, and returns the exit code: 0 for a pass,
// reused or run, the command's own code when it failed, or 2 when reuse could not run it. A key with any doubt, such
// as a file it could not read or a glob that matched nothing, runs the command and records nothing. A second run of
// a key waits for the first, and takes its pass. A pass is recorded only when the inputs are as they were at the start.
// A task with parts keys each part instead (runParts). With reuse off, args runs as written, every part with it.
func (j Job) RunReusing(ctx context.Context, args []string, opts Options) int {
	if len(args) == 0 {
		j.say("reuse: no command; usage: %s\n", usage)
		return 2
	}
	if j.Off {
		if opts.DryRun {
			j.say("reuse: %s=%s: run, reading and recording no pass: %s\n", passes.OffVar, passes.Off,
				command.FormatLine(args...))
			return 0
		}
		return j.runCommand(ctx, args)
	}
	if len(j.Parts) > 0 {
		return j.runParts(ctx, args, opts)
	}
	key, err := j.hashKey(args, opts.Base)
	if err == nil {
		err = j.Unkeyed
	}
	if err != nil {
		j.say("reuse: running %s with no pass to reuse or record: %v\n", j.Task.Name, err)
		if opts.DryRun {
			return 0
		}
		return j.runCommand(ctx, args)
	}
	if opts.DryRun || opts.Verbose {
		j.say("reuse: %s's key is %s\n", j.Task.Name, key)
	}
	if pass, ok := j.Store.Find(key); ok {
		j.sayReused(j.Task.Name, pass)
		return 0
	}
	if opts.DryRun {
		j.say("reuse: no pass of %s; run: %s\n", key, command.FormatLine(args...))
		return 0
	}
	held, err := j.Store.Join(key, lock.DescribeCommandHolder(args), func(holder string) {
		j.say("reuse: %s waits for the run of the same inputs by %s\n", j.Task.Name, holder)
	})
	if err != nil {
		j.say("reuse: running %s with no pass to reuse or record: %v\n", j.Task.Name, err)
		return j.runCommand(ctx, args)
	}
	defer func() {
		if err := held.Release(); err != nil {
			j.say("reuse: releasing %s: %v\n", held.Path, err)
		}
	}()
	if pass, ok := j.Store.Find(key); ok {
		j.sayReused(j.Task.Name, pass)
		return 0
	}
	code := j.runCommand(ctx, args)
	if code != 0 || ctx.Err() != nil {
		return code
	}
	after, err := j.hashKey(args, opts.Base)
	switch {
	case err != nil:
		j.say("reuse: no pass recorded for %s: %v\n", j.Task.Name, err)
	case after != key:
		j.say("reuse: no pass recorded for %s: its inputs changed while it ran\n", j.Task.Name)
	default:
		if err := j.Store.Record(key, j.Task.Name); err != nil {
			j.say("reuse: recording %s's pass: %v\n", j.Task.Name, err)
		}
		if err := j.Store.Prune(); err != nil {
			j.say("reuse: %v\n", err)
		}
	}
	return code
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
