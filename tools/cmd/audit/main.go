// Command audit counts the audit's metrics (tools/audit, RFC 11.5) over every module go.work uses, tests included.
// It fails on a finding tools/baselines/audit.txt does not hold, and on an entry there found less often than it says,
// and prints the carried-patch count.
//
//	audit [-dry-run] [-verbose] [-shrink [-yes]] [-diff [-base main]] [patterns...]
//
// -diff prints, for the conformance reviewer, how each metric moved since the merge base with -base, and judges
// nothing. -shrink lowers stale entries and writes only with -yes; nothing adds an entry but the commit that lands its
// metric.
package main

import (
	"bytes"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"strings"

	"telephone.computer/tools/audit"
	"telephone.computer/tools/internal/findings"
)

var check = findings.Check{
	Name:     "audit",
	Baseline: "tools/baselines/audit.txt",
	Header: `The audit's baseline (tools/baselines, RFC 11.5): what each metric counts today. It only shrinks.
mise run audit fails on a finding not listed here and on an entry found less often than it says;
go run ./tools/cmd/audit -shrink -yes lowers stale entries. Format: see tools/baselines.`,
	Analyzers: audit.All,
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
		mergeBase, err := gitOut("merge-base", "HEAD", *base)
		if err != nil {
			fmt.Fprintln(os.Stderr, "audit:", err)
			os.Exit(2)
		}
		opts.Diff = mergeBase
	}
	code := check.Run(".", flag.Args(), opts, os.Stdout, os.Stderr)
	if patches, err := audit.CarriedPatches("."); err != nil {
		fmt.Fprintln(os.Stderr, "audit:", err)
		code = max(code, 2)
	} else if !opts.DryRun {
		fmt.Printf("audit: %d carried patches in %s\n", len(patches), audit.Patches)
	}
	os.Exit(code)
}

func gitOut(args ...string) (string, error) {
	var stderr bytes.Buffer
	cmd := exec.Command("git", args...)
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("git %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return strings.TrimSpace(string(out)), nil
}
