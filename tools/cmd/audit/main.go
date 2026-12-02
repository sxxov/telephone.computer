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
	"telephone.computer/tools/internal/git"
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
	var opts findings.Options
	diff := flag.Bool("diff", false, "print how each metric moved since the merge base with -base, and judge nothing")
	base := flag.String("base", "main", "the branch -diff compares with, through its merge base")
	flag.BoolVar(&opts.DryRun, "dry-run", false, "print the metrics and patterns, and count nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "also print the findings the baseline holds")
	flag.BoolVar(&opts.Shrink, "shrink", false, "lower stale baseline entries to what is found (writes only with -yes)")
	flag.BoolVar(&opts.Yes, "yes", false, "write the shrunk baseline")
	flag.Parse()
	if *diff {
		mergeBase, err := git.RunOutput("", "merge-base", "HEAD", *base)
		if err != nil {
			fmt.Fprintln(os.Stderr, "audit:", err)
			os.Exit(2)
		}
		opts.Diff = mergeBase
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
