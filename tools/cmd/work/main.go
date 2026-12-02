// Command work runs a command over the Go workspace: an argument {modules} becomes go.work's module folders (core
// server shared tools) and {patterns} their package patterns (./core/... and so on). No task repeats go.work's list.
// With -configurations it runs the command once per workspace.Configurations entry, in that build's environment and
// over the modules it covers, and fails when any run fails; with -tested, once per workspace.Tested entry, the builds
// this machine runs the tests of.
//
//	work [-dry-run] [-verbose] [-yes] [-configurations | -tested] <command> [args...]
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"slices"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/workspace"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "print the expanded command and run nothing")
	verbose := flag.Bool("verbose", false, "print the expanded command before running it")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	each := flag.Bool("configurations", false, "run once per build the checks load (workspace.Configurations)")
	tested := flag.Bool("tested", false, "run once per build this machine tests (workspace.Tested)")
	flag.Parse()
	if flag.NArg() == 0 || *each && *tested {
		fmt.Fprintln(os.Stderr, "work: name a command to run, with -configurations or -tested at most")
		os.Exit(2)
	}
	modules, err := workspace.ListModules(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "work:", err)
		os.Exit(2)
	}
	var configurations []workspace.Configuration // the host's build alone
	switch {
	case *each:
		configurations = workspace.Configurations
	case *tested:
		configurations = workspace.Tested
	}
	code := 0
	for _, build := range workspace.ListBuilds(configurations, modules) {
		args := workspace.Expand(flag.Args(), build.Patterns)
		if *dryRun || *verbose {
			fmt.Println(command.FormatLine(slices.Concat(build.Env, args)...))
			if *dryRun {
				continue
			}
		}
		code = max(code, run(build, args))
	}
	os.Exit(code)
}

// run runs args in build's environment and returns the exit code, or 2 when the command could not run.
func run(build workspace.Build, args []string) int {
	spec := command.Spec{Env: build.Env, Stdin: os.Stdin, Stdout: os.Stdout, Stderr: os.Stderr}
	err := command.Run(context.Background(), spec, args[0], args[1:]...)
	if err == nil {
		return 0
	}
	fmt.Fprintln(os.Stderr, "work:", build.Wrap(err))
	if failed := (*command.Error)(nil); errors.As(err, &failed) && failed.ReadExitCode() >= 0 {
		return failed.ReadExitCode()
	}
	return 2
}
