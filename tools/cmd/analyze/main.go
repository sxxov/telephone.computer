// Command analyze runs our analyzers (analyzers.All) over every module go.work uses, tests included, in each build
// workspace.Configurations names. It fails on a finding tools/baselines/analyzers.txt does not hold, and on an entry
// there found less often than it says. With -v1 it runs analyzers.V1 over v1's connector runtime (packages/go.work)
// against tools/baselines/analyzers-v1.txt instead, in the host's build alone.
//
//	analyze [-v1] [-dry-run] [-verbose] [-shrink [-yes]] [-diff <commit>] [patterns...]
//
// -shrink lowers stale entries to what is found and drops fixed ones, and writes only with -yes. Nothing adds an
// entry or raises one: the commit that lands a rule adds its name to the rules line and its entries by hand.
package main

import (
	"flag"
	"os"

	"telephone.computer/tools/analyzers"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/workspace"
)

var check = findings.Check{
	Name:     "analyze",
	Baseline: "tools/baselines/analyzers.txt",
	Header: `The analyzers' baseline (tools/baselines): findings each analyzer tolerates today. It only shrinks.
mise run check fails on a finding not listed here and on an entry found less often than it says;
go run ./tools/cmd/analyze -shrink -yes lowers stale entries. Format: see tools/baselines.`,
	Analyzers:      analyzers.All,
	Configurations: workspace.Configurations,
}

var v1 = findings.Check{
	Name:     "analyze -v1",
	Baseline: "tools/baselines/analyzers-v1.txt",
	Header: `The baseline of the analyzers that also hold v1's connector runtime (analyzers.V1, packages/go.work).
It only shrinks; go run ./tools/cmd/analyze -v1 -shrink -yes lowers stale entries. Format: see tools/baselines.`,
	Analyzers: analyzers.V1,
	Workspace: "packages/go.work",
}

func main() {
	var opts findings.Options
	onV1 := flag.Bool("v1", false, "run analyzers.V1 over v1's connector runtime (packages/go.work) instead")
	flag.BoolVar(&opts.DryRun, "dry-run", false, "print the analyzers and patterns, and analyze nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "also print the findings the baseline holds")
	flag.BoolVar(&opts.Shrink, "shrink", false, "lower stale baseline entries to what is found (writes only with -yes)")
	flag.BoolVar(&opts.Yes, "yes", false, "write the shrunk baseline")
	flag.StringVar(&opts.Diff, "diff", "", "print how the findings changed since this commit's baseline, and judge nothing")
	flag.Parse()
	run := check
	if *onV1 {
		run = v1
	}
	os.Exit(run.Run(".", flag.Args(), opts, os.Stdout, os.Stderr))
}
