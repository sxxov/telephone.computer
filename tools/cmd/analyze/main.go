// Command analyze runs our analyzers (rules.Analyzers) over every module go.work uses, tests included, in each build
// workspace.Configurations names, checks that those builds read every hand-written file of ours (rule analysed), and
// judges the names of the sqlc queries (rule verbs).
// It fails on a finding tools/baselines/analyzers.txt does not hold, and on an entry there found less often than it
// says. With -v1 it runs rules.V1 over v1's connector runtime (packages/go.work) against
// tools/baselines/analyzers-v1.txt instead, in the host's build alone.
//
//	analyze [-v1] [-dry-run] [-verbose] [-shrink [-yes]] [-diff <commit>] [patterns...]
//
// -shrink lowers stale entries to what is found and drops fixed ones, and writes only with -yes. Nothing adds an
// entry or raises one: a rule lands with every finding it reports fixed.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/rules"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
	"telephone.computer/tools/lint/verbs"
)

var check = findings.Check{
	Name:     "analyze",
	Baseline: "tools/baselines/analyzers.txt",
	Header: `The analyzers' baseline (tools/baselines): findings each analyzer tolerates today. It only shrinks.
mise run check fails on a finding not listed here and on an entry found less often than it says;
go run ./tools/cmd/analyze -shrink -yes lowers stale entries. Format: see tools/baselines.`,
	Analyzers:      rules.Analyzers,
	Configurations: workspace.Configurations,
	Extra:          findOutsideBuilds,
	Section:        "analyzers",
}

// findOutsideBuilds finds what no analyzer reads: the files no build compiles (rule analysed), and the names of the
// sqlc queries, which rule verbs judges as it judges the methods sqlc makes of them.
func findOutsideBuilds(root string) ([]string, []baselines.Finding, error) {
	rules, found, err := findUnanalysed(root)
	if err != nil {
		return nil, nil, err
	}
	queries, err := verbs.CheckQueries(root)
	if err != nil {
		return nil, nil, err
	}
	return rules, append(found, queries...), nil
}

// findUnanalysed reports each file of ours that the builds the checks load leave unread: a hand-written product file
// none compiles, and a file one links from a package of ours no pattern matches. Neither the lint nor an analyzer
// reads it, so every rule would pass it by.
func findUnanalysed(root string) ([]string, []baselines.Finding, error) {
	folders := make([]string, len(scope.Products))
	for i, product := range scope.Products {
		folders[i] = scope.ShortenPath(product)
	}
	unread, err := workspace.ListUnanalysedPackages(context.Background(), root, workspace.Configurations, folders...)
	if err != nil {
		return nil, nil, err
	}
	found := make([]baselines.Finding, len(unread))
	for i, file := range unread {
		message := "no build the checks load (workspace.Configurations) compiles this file, so no rule reads it; " +
			"add a configuration that does"
		if file.Linked {
			message = "a build links this file from a package of ours the checks' patterns do not match (under " +
				"testdata/ or vendor/, through a symlink, or in a module replaced with a folder), so no rule reads " +
				"it; move the package where they reach"
		}
		found[i] = baselines.Finding{
			Key: baselines.Key{Rule: "analysed", File: file.File}, Pos: fmt.Sprintf("%s:%d", file.File, file.Line),
			Message: message,
		}
	}
	return []string{"analysed"}, found, nil
}

// checkLintPaths reports each path lint.yml names that names nothing in root's tree, which the check reads every run.
func checkLintPaths(root string) error {
	files, err := git.ListFiles(root)
	if err != nil {
		return err
	}
	return scope.Lint.CheckTree(files)
}

var v1 = findings.Check{
	Name:     "analyze -v1",
	Baseline: "tools/baselines/analyzers-v1.txt",
	Header: `The baseline of the analyzers that also hold v1's connector runtime (rules.V1, packages/go.work).
It only shrinks; go run ./tools/cmd/analyze -v1 -shrink -yes lowers stale entries. Format: see tools/baselines.`,
	Analyzers: rules.V1,
	Workspace: "packages/go.work",
}

func main() {
	var opts findings.Options
	onV1 := flag.Bool("v1", false, "run rules.V1 over v1's connector runtime (packages/go.work) instead")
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
	if err := checkLintPaths("."); err != nil {
		fmt.Fprintln(os.Stderr, "analyze:", err)
		os.Exit(1)
	}
	os.Exit(run.Run(".", flag.Args(), opts, os.Stdout, os.Stderr))
}
