// Command heavy runs a heavy job, a Gradle or xcodebuild build, a gomobile bind, an emulator or go test over the
// workspace, in one of the machine's slots (lock.Machine): it waits while every slot is held or the disk is under the
// floor, and says what it waits for, so the Mac stays usable however many builders run. Every task that runs a heavy
// job runs it through heavy (tools/tasks_test.go), and so does mise run heavy -- <command>, for one a task does not.
//
//	heavy [-dry-run] [-verbose] [-yes] command [args...]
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
	flag.Bool("yes", false, "accepted for the tools' common contract; heavy never prompts")
	flag.Parse()
	gitDir, err := git.CommonDir("")
	if err != nil {
		fmt.Fprintln(os.Stderr, "heavy: finding the git folder:", err)
		os.Exit(2)
	}
	// An interrupt stops the command with heavy, so no job runs on outside a slot.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	job := Job{Slots: lock.Machine(gitDir), Out: os.Stderr, Run: command.Run}
	code := job.Do(ctx, flag.Args(), opts)
	stop()
	os.Exit(code)
}
