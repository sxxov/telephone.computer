// Command audit counts the audit's metrics (rules.Metrics, RFC 11.5) over every module go.work uses, tests included, in
// each build workspace.Configurations names. It fails on a finding tools/baselines/audit.txt does not hold, and on an
// entry there found less often than it says, and prints the carried-patch count.
//
//	audit [-dry-run] [-verbose] [-shrink [-yes]] [-diff [-base main]] [patterns...]
//
// -diff prints, for the conformance reviewer, how each metric moved since the merge base with -base, and judges
// nothing. -shrink lowers stale entries and writes only with -yes; nothing adds an entry but the commit that lands its
// metric.
package main

import (
	"flag"
	"fmt"
	"os"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/rules"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
)

var check = findings.Check{
	Name:     "audit",
	Baseline: "tools/baselines/audit.txt",
	Header: `The audit's baseline (tools/baselines, RFC 11.5): what each metric counts today. It only shrinks.
mise run audit fails on a finding not listed here and on an entry found less often than it says;
go run ./tools/cmd/audit -shrink -yes lowers stale entries. Format: see tools/baselines.`,
	Analyzers:      rules.Metrics,
	Configurations: workspace.Configurations,
	Section:        "audit",
}

func main() {
	opts, err := findings.ParseOptions(".", flag.CommandLine, os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "audit:", err)
		os.Exit(2)
	}
	code := check.Run(".", flag.Args(), opts, os.Stdout, os.Stderr)
	if patches, err := scope.ListCarriedPatches("."); err != nil {
		fmt.Fprintln(os.Stderr, "audit:", err)
		code = max(code, 2)
	} else if !opts.DryRun {
		fmt.Printf("audit: %d carried patches in %s\n", len(patches), scope.Patches)
	}
	os.Exit(code)
}
