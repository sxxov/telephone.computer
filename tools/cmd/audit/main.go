// Command audit counts the audit's metrics (rules.Metrics, RFC 11.5) over every module go.work uses, tests included, in
// each build workspace.Configurations names. It fails on any finding, and prints the carried-patch count.
//
//	audit [-dry-run] [-verbose] [patterns...]
package main

import (
	"flag"
	"fmt"
	"os"

	"telephone.computer/tools/internal/rules"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
)

var check = rules.Check{
	Name:           "audit",
	Analyzers:      rules.Metrics,
	Configurations: workspace.Configurations,
	Section:        "audit",
}

func main() {
	var opts rules.Options
	opts.Register(flag.CommandLine)
	flag.Parse()
	code := check.Run(".", flag.Args(), opts, os.Stdout, os.Stderr)
	if patches, err := scope.ListCarriedPatches("."); err != nil {
		fmt.Fprintln(os.Stderr, "audit:", err)
		code = max(code, 2)
	} else if !opts.DryRun {
		fmt.Printf("audit: %d carried patches in %s\n", len(patches), scope.Patches)
	}
	os.Exit(code)
}
