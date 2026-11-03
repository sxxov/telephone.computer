// Command work runs a command over the Go workspace: an argument {modules} becomes go.work's module folders (core
// server shared tools) and {patterns} their package patterns (./core/... and so on). No task repeats go.work's list.
//
//	work [-dry-run] [-verbose] [-yes] <command> [args...]
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/workspace"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "print the expanded command and run nothing")
	verbose := flag.Bool("verbose", false, "print the expanded command before running it")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	if flag.NArg() == 0 {
		fmt.Fprintln(os.Stderr, "work: name a command to run")
		os.Exit(2)
	}
	modules, err := workspace.Modules(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "work:", err)
		os.Exit(2)
	}
	args := workspace.Expand(flag.Args(), modules)
	if *dryRun || *verbose {
		fmt.Println(strings.Join(args, " "))
		if *dryRun {
			return
		}
	}
	spec := command.Spec{Stdin: os.Stdin, Stdout: os.Stdout, Stderr: os.Stderr}
	err = command.Run(context.Background(), spec, args[0], args[1:]...)
	var failed *command.Error
	switch {
	case errors.As(err, &failed) && failed.ExitCode() >= 0:
		os.Exit(failed.ExitCode())
	case err != nil:
		fmt.Fprintln(os.Stderr, "work:", err)
		os.Exit(2)
	}
}
