package rules

import (
	"fmt"
	"io"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
)

// Check is what tools/cmd/analyze, tools/cmd/audit and tools/cmd/accessibility share: a named set of analyzers run over
// go.work's modules, tests included, and the findings no analyzer makes.
type Check struct {
	Name      string
	Analyzers []*analysis.Analyzer
	// Extra adds findings that no analyzer produces, under rules of their own; it may be nil.
	Extra func(root string) (rules []string, found []findings.Finding, err error)
	// Workspace is the go.work file, relative to the root, whose modules the check loads; empty is workspace.Default.
	Workspace string
	// Configurations are the builds the analyzers load, each over the patterns in its modules; nil loads the host's
	// build alone. A finding two builds share counts once.
	Configurations []workspace.Configuration
	// Section is the section of lint.yml that holds the check's rules, each of which must be one the check holds; empty
	// is none.
	Section string
}

// Run runs the check in root over patterns (go.work's modules when none), writes its verdict, and returns the exit
// code: 0 when nothing is found, 1 on any finding, 2 when the check could not run.
func (c Check) Run(root string, patterns []string, opts Options, stdout, stderr io.Writer) int {
	if len(patterns) == 0 {
		modules, err := workspace.ReadModules(root, c.Workspace)
		if err != nil {
			return c.fail(stderr, err)
		}
		patterns = workspace.ListPatterns(modules)
	}
	if opts.DryRun || opts.Verbose {
		c.printPlan(patterns, stdout)
	}
	if opts.DryRun {
		return 0
	}
	rules, found, err := c.Collect(root, patterns)
	if err != nil {
		return c.fail(stderr, err)
	}
	var problems []string
	if err := scope.Lint.CheckRules(c.Section, rules); c.Section != "" && err != nil {
		problems = append(problems, err.Error())
	}
	for _, finding := range found {
		problems = append(problems, finding.String())
	}
	for _, problem := range problems {
		_, _ = fmt.Fprintln(stderr, problem)
	}
	if len(problems) > 0 {
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "%s: %d rules, no findings\n", c.Name, len(rules))
	return 0
}

// printPlan prints what a run would judge: each analyzer, the patterns, and each build over them.
func (c Check) printPlan(patterns []string, stdout io.Writer) {
	for _, analyzer := range c.Analyzers {
		_, _ = fmt.Fprintf(stdout, "rule %s: %s\n", analyzer.Name, cutFirstLine(analyzer.Doc))
	}
	_, _ = fmt.Fprintf(stdout, "patterns %s, tests included\n", strings.Join(patterns, " "))
	for _, build := range workspace.ListBuilds(c.Configurations, patterns) {
		_, _ = fmt.Fprintf(stdout, "build %s [%s] over %s\n", build.Name, strings.Join(build.Env, " "),
			strings.Join(build.Patterns, " "))
	}
}

// Collect runs the check's analyzers in root over patterns, in each of its builds, and its Extra, and returns the rules
// they hold and what they found, files relative to root.
func (c Check) Collect(root string, patterns []string) ([]string, []findings.Finding, error) {
	var rules []string
	var found []findings.Finding
	if len(c.Analyzers) > 0 {
		dir, gowork, err := workspace.Resolve(root, c.Workspace)
		if err != nil {
			return nil, nil, err
		}
		builds := workspace.ListBuilds(c.Configurations, patterns, workspace.FormatEnv(gowork))
		found, err = MergeAcrossBuilds(builds, func(build workspace.Build) ([]findings.Finding, error) {
			return driver.Run(dir, build.Env, c.Analyzers, build.Patterns...)
		})
		if err != nil {
			return nil, nil, err
		}
		for _, analyzer := range c.Analyzers {
			rules = append(rules, analyzer.Name)
		}
	}
	if c.Extra != nil {
		extraRules, extra, err := c.Extra(root)
		if err != nil {
			return nil, nil, err
		}
		rules = append(rules, extraRules...)
		found = append(found, extra...)
	}
	return rules, found, nil
}

func (c Check) fail(stderr io.Writer, err error) int {
	_, _ = fmt.Fprintf(stderr, "%s: %v\n", c.Name, err)
	return 2
}

func cutFirstLine(text string) string {
	line, _, _ := strings.Cut(text, "\n")
	return line
}
