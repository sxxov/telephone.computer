package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"syscall"
	"time"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/lock"
	"telephone.computer/tools/internal/steps"
)

// Options are heavy's flags.
type Options struct {
	DryRun, Verbose bool
	Simulator       string
}

type Job struct {
	Slots lock.HeavySlots
	// Out takes heavy's own lines, apart from the command's output.
	Out io.Writer
	Run command.Runner
}

// RunInSlot runs args in a slot and returns the command's exit code, or 2 when heavy could not run it. The command gets
// heavy's input and output, and lock.SlotVar naming its slot, so a heavy job it starts runs in that slot too. When ctx
// ends for a command.Stopped, a job still waiting stops waiting, a running command gets the signal and heavy waits
// for it to exit, and either way heavy exits as a shell does for that signal, 128 plus its number.
func (j Job) RunInSlot(ctx context.Context, args []string, opts Options) int {
	if len(args) == 0 {
		j.say("heavy: no command; usage: heavy [-dry-run] [-verbose] [-yes] [-simulator model] command [args...]\n")
		return 2
	}
	if opts.DryRun {
		if j.Slots.Held != "" {
			j.say("heavy: run in %s: %s\n", j.Slots.Held, command.FormatLine(args...))
		} else {
			j.say("heavy: take one of %d slots in %s, once %s is free, then run: %s\n", j.Slots.Count, j.Slots.Dir,
				lock.FormatGiB(j.Slots.Floor), command.FormatLine(args...))
		}
		if opts.Simulator != "" {
			j.say("heavy: use the slot's private %s Simulator\n", opts.Simulator)
		}
		return 0
	}
	start := time.Now()
	waited := false
	held, err := j.Slots.Take(ctx, lock.DescribeCommandHolder(args), func(reason string) {
		waited = true
		j.say("heavy: %s waits for %s\n", args[0], reason)
	})
	if code, ok := checkStopped(ctx); ok {
		j.say("heavy: %s %v while it waited\n", args[0], context.Cause(ctx))
		return code
	}
	if err != nil {
		j.say("heavy: %v\n", err)
		return 2
	}
	defer func() {
		if err := held.Release(); err != nil {
			j.say("heavy: releasing %s: %v\n", held.Path, err)
		}
	}()
	if waited || opts.Verbose {
		j.say("heavy: %s runs in %s after %s\n", args[0], held.Path, steps.MeasureSince(start))
	}
	if opts.Simulator != "" {
		id, err := selectSimulator(ctx, j.Run, opts.Simulator, held.Path)
		if code, stopped := checkStopped(ctx); stopped {
			return code
		}
		if err != nil {
			j.say("heavy: selecting the slot's Simulator: %v\n", err)
			return 2
		}
		args = append(slices.Clone(args), "-destination", "platform=iOS Simulator,id="+id)
	}
	spec := command.Spec{Env: []string{lock.SlotVar + "=" + held.Path}, Stdin: os.Stdin, Stdout: os.Stdout,
		Stderr: os.Stderr}
	err = j.Run(ctx, spec, args[0], args[1:]...)
	var failed *command.Error
	if code, ok := checkStopped(ctx); ok {
		return code
	}
	switch {
	case err == nil:
		return 0
	case errors.As(err, &failed) && failed.ReadExitCode() >= 0:
		return failed.ReadExitCode()
	default:
		j.say("heavy: %v\n", err)
		return 2
	}
}

// checkStopped returns the exit code for the signal that stopped heavy, when one did: 128 plus its number, as a shell
// reports a command a signal ended.
func checkStopped(ctx context.Context) (int, bool) {
	var stop command.Stopped
	if !errors.As(context.Cause(ctx), &stop) {
		return 0, false
	}
	if number, ok := stop.Signal.(syscall.Signal); ok {
		return 128 + int(number), true
	}
	return 1, true
}

func (j Job) say(format string, args ...any) { _, _ = fmt.Fprintf(j.Out, format, args...) }
