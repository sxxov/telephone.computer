// Command licence checks the server build (default ./server/...) for forbidden modules and the iOS and Android
// core builds for native code outside scope.Cgo. The -goos and -goarch flags change the server's target.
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
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
	"telephone.computer/tools/lint/licence"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "print the go commands and the rules, and run nothing")
	verbose := flag.Bool("verbose", false, "print every module the server build links")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	goos := flag.String("goos", workspace.Server.ReadEnv("GOOS"), "the target operating system, the server's by default")
	goarch := flag.String("goarch", workspace.Server.ReadEnv("GOARCH"), "the target architecture, the server's by default")
	flag.Parse()
	patterns := flag.Args()
	if len(patterns) == 0 {
		patterns = []string{"./server/..."}
	}
	env := workspace.Server.Extend("GOOS="+*goos, "GOARCH="+*goarch).Env
	const appArch = "arm64"
	var appBuilds []workspace.Build
	for _, goos := range []string{"ios", "android"} {
		appBuilds = append(appBuilds, workspace.Build{
			Name:     goos + "/" + appArch,
			Env:      workspace.Host.Extend("GOOS="+goos, "GOARCH="+appArch, "CGO_ENABLED=1").Env,
			Patterns: []string{"./core/api"},
		})
	}
	if *dryRun {
		printListCommand(env, patterns...)
		for _, rule := range licence.Server {
			fmt.Printf("forbid %s (%s): %s\n", rule.Module, rule.Licence, rule.Why)
		}
		for _, build := range appBuilds {
			printListCommand(build.Env, build.Patterns...)
		}
		for _, path := range scope.Cgo {
			fmt.Println("allow C in", path)
		}
		return
	}
	ctx := context.Background()
	os.Exit(max(checkServer(ctx, env, patterns, *verbose), checkApps(ctx, appBuilds)))
}

func printListCommand(env []string, patterns ...string) {
	args := workspace.ListPackageArgs(workspace.PackageFields, false, false, patterns...)
	fmt.Println(command.FormatLine(slices.Concat(env, []string{"go"}, args)...))
}

func checkServer(ctx context.Context, env, patterns []string, verbose bool) int {
	packages, err := workspace.ListPackages(ctx, ".", env, false, patterns...) // tests do not ship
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

func checkApps(ctx context.Context, builds []workspace.Build) int {
	status := 0
	for _, build := range builds {
		packages, err := workspace.ListPackages(ctx, ".", build.Env, false, build.Patterns...)
		if err != nil {
			fmt.Fprintf(os.Stderr, "%s: %v\n", build.Name, err)
			status = 2
			continue
		}
		for _, violation := range licence.CheckCgo(packages, scope.Cgo) {
			fmt.Fprintf(os.Stderr, "%s: %s\n", build.Name, violation)
			status = max(status, 1)
		}
	}
	return status
}
