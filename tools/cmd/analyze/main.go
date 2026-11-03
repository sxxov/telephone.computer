// Command analyze runs our analyzers (analyzers.All) over every module go.work uses, tests included. It fails on a
// finding tools/baselines/analyzers.txt does not hold, and on an entry there found less often than it says.
//
//	analyze [-dry-run] [-verbose] [-shrink [-yes]] [-diff <commit>] [patterns...]
//
// -shrink lowers stale entries to what is found and drops fixed ones, and writes only with -yes. Nothing adds an
// entry or raises one: the commit that lands a rule adds its name to the rules line and its entries by hand.
package main

import (
	"flag"
	"os"

	"telephone.computer/tools/analyzers"
	"telephone.computer/tools/internal/findings"
)

var check = findings.Check{
	Name:     "analyze",
	Baseline: "tools/baselines/analyzers.txt",
	Header: `The analyzers' baseline (tools/baselines): findings each analyzer tolerates today. It only shrinks.
mise run check fails on a finding not listed here and on an entry found less often than it says;
go run ./tools/cmd/analyze -shrink -yes lowers stale entries. Format: see tools/baselines.`,
	Analyzers: analyzers.All,
}

func main() {
	var opts findings.Options
	flag.BoolVar(&opts.DryRun, "dry-run", false, "print the analyzers and patterns, and analyze nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "also print the findings the baseline holds")
	flag.BoolVar(&opts.Shrink, "shrink", false, "lower stale baseline entries to what is found (writes only with -yes)")
	flag.BoolVar(&opts.Yes, "yes", false, "write the shrunk baseline")
	flag.StringVar(&opts.Diff, "diff", "", "print how the findings changed since this commit's baseline, and judge nothing")
	flag.Parse()
	os.Exit(check.Run(".", flag.Args(), opts, os.Stdout, os.Stderr))
}
