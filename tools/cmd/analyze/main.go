// Command analyze runs our analyzers (analyzers.All) over every module go.work uses, tests included. It fails on a
// finding the baseline does not hold, and on a baseline entry found less often than it says.
//
//	analyze [-dry-run] [-verbose] [-shrink [-yes]] [patterns...]
//
// -shrink lowers stale entries to what is found and drops fixed ones, and writes the baseline only with -yes. Nothing
// adds an entry or raises one: the commit that lands a rule writes its entries by hand.
package main

import (
	"bytes"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"telephone.computer/tools/analyzers"
	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/workspace"
)

// Baseline is the analyzers' baseline, relative to the repository root.
const Baseline = "tools/baselines/analyzers.txt"

const header = `The analyzers' baseline (tools/baselines): findings each analyzer tolerates today. It only shrinks.
One entry per line: <count> <analyzer> <file>#<declaration>. mise run check fails on a finding not listed here and on
an entry found less often than it says; ` + "`go run ./tools/cmd/analyze -shrink -yes`" + ` lowers stale entries.`

func main() {
	dryRun := flag.Bool("dry-run", false, "print the analyzers and patterns, and analyze nothing")
	verbose := flag.Bool("verbose", false, "also print the findings the baseline holds")
	shrink := flag.Bool("shrink", false, "lower stale baseline entries to what is found (writes only with -yes)")
	yes := flag.Bool("yes", false, "write the shrunk baseline")
	flag.Parse()
	os.Exit(run(".", flag.Args(), options{dryRun: *dryRun, verbose: *verbose, shrink: *shrink, yes: *yes},
		os.Stdout, os.Stderr))
}

type options struct{ dryRun, verbose, shrink, yes bool }

func run(root string, patterns []string, opts options, stdout, stderr io.Writer) int {
	if len(patterns) == 0 {
		modules, err := workspace.Modules(root)
		if err != nil {
			return fail(stderr, err)
		}
		patterns = workspace.Patterns(modules)
	}
	if opts.dryRun {
		for _, analyzer := range analyzers.All {
			_, _ = fmt.Fprintf(stdout, "analyzer %s: %s\n", analyzer.Name, analyzer.Doc)
		}
		_, _ = fmt.Fprintf(stdout, "patterns %s, tests included; baseline %s\n", strings.Join(patterns, " "), Baseline)
		return 0
	}
	data, err := os.ReadFile(root + "/" + Baseline)
	if err != nil {
		return fail(stderr, err)
	}
	entries, err := baselines.Parse(bytes.NewReader(data))
	if err != nil {
		return fail(stderr, fmt.Errorf("%s: %w", Baseline, err))
	}
	findings, err := driver.Run(root, nil, analyzers.All, patterns...)
	if err != nil {
		return fail(stderr, err)
	}
	over, stale := baselines.Compare(entries, findings)
	if opts.verbose {
		for _, finding := range findings {
			_, _ = fmt.Fprintf(stdout, "%s [%s]\n", finding, finding.Key)
		}
	}
	if opts.shrink {
		return writeShrunk(root, entries, findings, opts.yes, stdout, stderr)
	}
	for _, finding := range over {
		_, _ = fmt.Fprintln(stderr, finding)
	}
	for _, entry := range stale {
		_, _ = fmt.Fprintf(stderr, "%s: stale entry %s: found %d; run with -shrink -yes\n", Baseline, entry.Key, entry.Count)
	}
	if len(over) > 0 || len(stale) > 0 {
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "analyze: %d analyzers, %d findings, all in the baseline\n", len(analyzers.All), len(findings))
	return 0
}

func writeShrunk(root string, entries []baselines.Entry, findings []baselines.Finding, yes bool,
	stdout, stderr io.Writer,
) int {
	var out bytes.Buffer
	if err := baselines.Format(&out, header, baselines.Shrink(entries, findings)); err != nil {
		return fail(stderr, err)
	}
	if !yes {
		_, _ = fmt.Fprintf(stdout, "would write %s:\n%s", Baseline, out.String())
		return 0
	}
	if err := os.WriteFile(root+"/"+Baseline, out.Bytes(), 0o644); err != nil {
		return fail(stderr, err)
	}
	return 0
}

func fail(stderr io.Writer, err error) int {
	_, _ = fmt.Fprintln(stderr, "analyze:", err)
	return 2
}
