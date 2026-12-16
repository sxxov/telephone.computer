// Command reuse runs a check task's command unless a pass of the same inputs answers for it (proposal 0055). The key is
// a SHA-256 over the task, its command as run, the toolchains and environment it reads, and the bytes of every file
// its sources in mise.toml match, tracked or not, ignored ones left out. Passes live in one store of the repository's
// shared git folder (tools/internal/passes), so a pass in one worktree answers in every other, and a second run of
// one key waits for the first's answer instead of running beside it. With TELEPHONE_REUSE=off, as the gate and the
// nightly run, it runs the command and reads and records nothing.
//
// A task whose run answers for several shares of its work, each with inputs of its own, names each with -part: the
// task that holds the share's sources, and the arguments the run adds for it. Each part keeps its own pass, and one run
// of the command, with the arguments of the parts no pass answers, stands for them all.
//
//	reuse [-dry-run] [-verbose] [-yes] [-base branch] [-part task=arg,arg]... command [args...]
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/passes"
)

func main() {
	var opts Options
	flag.BoolVar(&opts.DryRun, "dry-run", false, "say the key and whether a pass answers it, and run nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "say the key, even when a pass answers it")
	flag.StringVar(&opts.Base, "base", "", "key the inputs as the merge base with this branch holds them too")
	flag.Bool("yes", false, "accepted for the tools' common contract; reuse never prompts")
	flag.Func("part", "a share of the run with its own pass: task=arg,arg, the task holding its sources and the "+
		"arguments the run adds for it; repeat for each", func(value string) error {
		part, err := passes.ParsePartFlag(value)
		if err != nil {
			return err
		}
		opts.Parts = append(opts.Parts, part)
		return nil
	})
	flag.Parse()
	// As heavy does: the first interrupt, terminate or hang-up goes on to the running command, which reuse waits for,
	// and records nothing for. A second one ends reuse itself.
	ctx, stop := context.WithCancelCause(context.Background())
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	go func() {
		caught := <-signals
		signal.Stop(signals)
		stop(command.Stopped{Signal: caught})
	}()
	job := Job{Off: os.Getenv(passes.OffVar) == passes.Off, Env: os.Environ(), Out: os.Stderr, Run: command.Run}
	if !job.Off {
		job.Root, job.Task, job.Store, job.Unkeyed = findTask(ctx)
		job.Parts = readParts(ctx, opts.Parts)
	}
	os.Exit(job.RunReusing(ctx, flag.Args(), opts))
}

// usage is reuse's command line.
const usage = "reuse [-dry-run] [-verbose] [-yes] [-base branch] [-part task=arg,arg]... command [args...]"

// readParts reads the task of each -part flag, as mise reads it. A part whose task mise cannot read has doubt in its
// key, and runs.
func readParts(ctx context.Context, flags []passes.PartFlag) []Part {
	parts := make([]Part, len(flags))
	for i, written := range flags {
		parts[i].Args = written.Args
		parts[i].Task, parts[i].Unkeyed = mise.ReadTask(ctx, "", nil, written.Name)
		parts[i].Task.Name = written.Name
	}
	return parts
}

// findTask finds the repository's folder, the task mise runs this command for (MISE_TASK_NAME), and the machine's
// store, or why not.
func findTask(ctx context.Context) (string, mise.Task, passes.Store, error) {
	name := os.Getenv("MISE_TASK_NAME")
	if name == "" {
		return "", mise.Task{}, passes.Store{}, errors.New("no MISE_TASK_NAME: run it as a mise task")
	}
	root, err := git.RunOutput("", "rev-parse", "--show-toplevel")
	if err != nil {
		return "", mise.Task{Name: name}, passes.Store{}, err
	}
	gitDir, err := git.FindCommonDir("")
	if err != nil {
		return "", mise.Task{Name: name}, passes.Store{}, fmt.Errorf("finding the git folder: %w", err)
	}
	task, err := mise.ReadTask(ctx, "", nil, name)
	if err != nil {
		return "", mise.Task{Name: name}, passes.Store{}, err
	}
	return mise.ResolvePath(root), task, passes.FindMachineStore(gitDir), nil
}
