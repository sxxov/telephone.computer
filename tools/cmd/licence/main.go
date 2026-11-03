// Command licence fails when the server's build links a module that licence.Server forbids. It lists the exact
// import graph of the patterns it is given (default ./server/...) for the deploy target, tests excluded.
//
//	licence [-dry-run] [-verbose] [-yes] [-goos linux] [-goarch amd64] [patterns...]
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"strings"

	"telephone.computer/tools/licence"
	"telephone.computer/tools/workspace"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "print the go command and the rules, and run nothing")
	verbose := flag.Bool("verbose", false, "print every module the build links")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	goos := flag.String("goos", "linux", "the target operating system: the server deploys to Linux")
	goarch := flag.String("goarch", "amd64", "the target architecture")
	flag.Parse()
	patterns := flag.Args()
	if len(patterns) == 0 {
		patterns = []string{"./server/..."}
	}
	env := []string{"GOOS=" + *goos, "GOARCH=" + *goarch}
	if *dryRun {
		fmt.Printf("%s go %s\n", strings.Join(env, " "), strings.Join(workspace.ListArgs(false, patterns...), " "))
		for _, rule := range licence.Server {
			fmt.Printf("forbid %s (%s): %s\n", rule.Module, rule.Licence, rule.Why)
		}
		return
	}
	os.Exit(run(env, patterns, *verbose))
}

func run(env, patterns []string, verbose bool) int {
	packages, err := workspace.List(context.Background(), ".", env, false, patterns...) // tests do not ship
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
