// Command licence fails when the server's build links a module that licence.Server forbids. It lists the exact
// import graph of the patterns it is given (default ./server/...) in the server's build as it ships
// (workspace.Server), tests excluded; -goos and -goarch change its target.
//
//	licence [-dry-run] [-verbose] [-yes] [-goos linux] [-goarch amd64] [patterns...]
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"slices"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/workspace"
	"telephone.computer/tools/lint/licence"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "print the go command and the rules, and run nothing")
	verbose := flag.Bool("verbose", false, "print every module the build links")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	goos := flag.String("goos", workspace.Server.ReadEnv("GOOS"), "the target operating system, the server's by default")
	goarch := flag.String("goarch", workspace.Server.ReadEnv("GOARCH"), "the target architecture, the server's by default")
	flag.Parse()
	patterns := flag.Args()
	if len(patterns) == 0 {
		patterns = []string{"./server/..."}
	}
	env := workspace.Server.Extend("GOOS="+*goos, "GOARCH="+*goarch).Env
	if *dryRun {
		args := workspace.ListPackageArgs(workspace.PackageFields, false, false, patterns...)
		fmt.Println(command.FormatLine(slices.Concat(env, []string{"go"}, args)...))
		for _, rule := range licence.Server {
			fmt.Printf("forbid %s (%s): %s\n", rule.Module, rule.Licence, rule.Why)
		}
		return
	}
	os.Exit(run(env, patterns, *verbose))
}

func run(env, patterns []string, verbose bool) int {
	packages, err := workspace.ListPackages(context.Background(), ".", env, false, patterns...) // tests do not ship
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 2
	}
	if verbose {
		seen := map[string]bool{}
		for _, pkg := range packages {
			if pkg.Module != nil && !seen[pkg.Module.Path] {
				seen[pkg.Module.Path] = true
				fmt.Println("links", pkg.Module.Path)
			}
		}
	}
	violations := licence.Check(packages, licence.Server)
	for _, violation := range violations {
		fmt.Fprintln(os.Stderr, violation)
	}
	if len(violations) > 0 {
		return 1
	}
	return 0
}
