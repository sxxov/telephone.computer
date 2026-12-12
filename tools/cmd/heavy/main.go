// Command heavy runs a heavy job, a Gradle or xcodebuild build, a gomobile bind, an emulator or go test over the
// workspace, in one of the machine's slots (lock.FindMachineSlots): it waits while every slot is held or the disk is
// under the floor, and says what it waits for, so the Mac stays usable however many builders run. Every task that runs
// a heavy job runs it through heavy (tools/lint/tasks/tasks_test.go), and so does mise run heavy -- <command>, for one
// a task does not.
//
//	heavy [-dry-run] [-verbose] [-yes] [-simulator model] command [args...]
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/lock"
)

func main() {
	var opts Options
	flag.BoolVar(&opts.DryRun, "dry-run", false, "say which slots the command would take, and run nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "say which slot the command runs in, even when it did not wait")
	flag.StringVar(&opts.Simulator, "simulator", "", "give xcodebuild the slot's private Simulator of this model")
	flag.Bool("yes", false, "accepted for the tools' common contract; heavy never prompts")
	flag.Parse()
	gitDir, err := git.FindCommonDir("")
	if err != nil {
		fmt.Fprintln(os.Stderr, "heavy: finding the git folder:", err)
		os.Exit(2)
	}
	// The first interrupt, terminate or hang-up stops a wait at once, and goes on to a running command, which heavy
	// waits for, so no job runs on outside its slot and none is killed mid-write. A second one ends heavy itself.
	ctx, stop := context.WithCancelCause(context.Background())
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	go func() {
		caught := <-signals
		signal.Stop(signals)
		stop(command.Stopped{Signal: caught})
	}()
	job := Job{Slots: lock.FindMachineSlots(gitDir), Out: os.Stderr, Run: command.Run}
	os.Exit(job.RunInSlot(ctx, flag.Args(), opts))
}
