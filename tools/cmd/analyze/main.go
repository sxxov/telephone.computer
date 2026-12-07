// Command analyze runs our analyzers (rules.Analyzers) over every module go.work uses, tests included, in each build
// workspace.Configurations names, checks that those builds read every hand-written file of ours (rule analysed), and
// judges the names of the sqlc queries (rule verbs).
// It fails on any finding: a rule lands with every finding it reports fixed. With -v1 it runs rules.V1 over v1's
// connector runtime (packages/go.work) instead, in the host's build alone.
//
//	analyze [-v1] [-dry-run] [-verbose] [patterns...]
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"slices"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/rules"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
	"telephone.computer/tools/lint/verbs"
)

var check = rules.Check{
	Name:           "analyze",
	Analyzers:      rules.Analyzers,
	Configurations: workspace.Configurations,
	Extra:          findOutsideBuilds,
	Section:        "analyzers",
}

// A finder finds, under its rule, what no analyzer reads: what lies outside the builds the analyzers load.
type finder struct {
	rule string
	find func(root string) ([]findings.Finding, error)
}

// finders run beside the analyzers: one finds the files no build compiles (rule analysed), the other judges the names
// of the sqlc queries as rule verbs judges the methods sqlc makes of them. They are data, so the meta-test holds each
// finder a rule's package declares to this list, as it holds each analyzer to rules.Analyzers.
var finders = []finder{
	{rule: "analysed", find: findUnanalysed},
	{rule: verbs.Analyzer.Name, find: verbs.CheckQueries},
}

// findOutsideBuilds runs every finder, and returns what they found and the rules among theirs no analyzer holds.
func findOutsideBuilds(root string) ([]string, []findings.Finding, error) {
	var own []string
	var found []findings.Finding
	for _, f := range finders {
		more, err := f.find(root)
		if err != nil {
			return nil, nil, err
		}
		if !slices.ContainsFunc(rules.Analyzers, func(a *analysis.Analyzer) bool { return a.Name == f.rule }) {
			own = append(own, f.rule)
		}
		found = append(found, more...)
	}
	return own, found, nil
}

// findUnanalysed reports each file of ours that the builds the checks load leave unread: a hand-written product file
// none compiles, and a file one links from a package of ours no pattern matches. Neither the lint nor an analyzer
// reads it, so every rule would pass it by.
func findUnanalysed(root string) ([]findings.Finding, error) {
	folders := make([]string, len(scope.Products))
	for i, product := range scope.Products {
		folders[i] = scope.ShortenPath(product)
	}
	unread, err := workspace.ListUnanalysedPackages(context.Background(), root, workspace.Configurations, folders...)
	if err != nil {
		return nil, err
	}
	found := make([]findings.Finding, len(unread))
	for i, file := range unread {
		message := "no build the checks load (workspace.Configurations) compiles this file, so no rule reads it; " +
			"add a configuration that does"
		if file.Linked {
			message = "a build links this file from a package of ours the checks' patterns do not match (under " +
				"testdata/ or vendor/, through a symlink, or in a module replaced with a folder), so no rule reads " +
				"it; move the package where they reach"
		}
		found[i] = findings.Finding{
			Rule: "analysed", Pos: fmt.Sprintf("%s:%d", file.File, file.Line),
			Message: message,
		}
	}
	return found, nil
}

// checkLintPaths reports each path lint.yml names that names nothing in root's tree, which the check reads every run.
func checkLintPaths(root string) error {
	files, err := git.ListFiles(root)
	if err != nil {
		return err
	}
	return scope.Lint.CheckTree(files)
}

var v1 = rules.Check{
	Name:      "analyze -v1",
	Analyzers: rules.V1,
	Workspace: "packages/go.work",
}

func main() {
	var opts rules.Options
	onV1 := flag.Bool("v1", false, "run rules.V1 over v1's connector runtime (packages/go.work) instead")
	opts.Register(flag.CommandLine)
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
