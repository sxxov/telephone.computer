// Package findings is what tools/cmd/analyze and tools/cmd/audit share: run a set of analyzers over go.work's modules,
// tests included, and hold the findings to a shrink-only baseline.
package findings

import (
	"bytes"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/workspace"
)

// Check is one baselined check.
type Check struct {
	Name string
	// Baseline is the baseline file, relative to the repository root.
	Baseline string
	// Header heads a rewritten baseline.
	Header    string
	Analyzers []*analysis.Analyzer
	// Extra adds findings that no analyzer produces, under rules of their own; it may be nil.
	Extra func(root string) (rules []string, findings []baselines.Finding, err error)
	// Workspace is the go.work file, relative to the root, whose modules the check loads; empty is workspace.Default.
	Workspace string
	// Configurations are the builds the analyzers load, each over the patterns in its modules; nil loads the host's
	// build alone. A finding two builds share counts once.
	Configurations []workspace.Configuration
	// Unjudged are rules whose findings are not judged yet, for UnjudgedWhy: Run prints how they moved from their
	// entries and fails on nothing they find, and -shrink keeps their entries as they are.
	Unjudged    []string
	UnjudgedWhy string
	// Section is the section of lint.yml that holds the check's rules, each of which must be one the check holds; empty
	// is none.
	Section string
}

// Options are the flags every baselined check takes.
type Options struct {
	DryRun, Verbose, Shrink, Yes bool
	// Diff, when set, prints how the findings changed since that commit's baseline instead of judging them.
	Diff string
}

// Run runs the check in root over patterns (go.work's modules when none), writes its verdict, and returns the exit
// code: 0 when every finding is in the baseline and no entry is stale, 1 when not, 2 when the check could not run.
func (c Check) Run(root string, patterns []string, opts Options, stdout, stderr io.Writer) int {
	if len(patterns) == 0 {
		modules, err := workspace.ReadModules(root, c.Workspace)
		if err != nil {
			return c.fail(stderr, err)
		}
		patterns = workspace.ListPatterns(modules)
	}
	if opts.DryRun {
		for _, analyzer := range c.Analyzers {
			_, _ = fmt.Fprintf(stdout, "rule %s: %s\n", analyzer.Name, cutFirstLine(analyzer.Doc))
		}
		_, _ = fmt.Fprintf(stdout, "patterns %s, tests included; baseline %s\n", strings.Join(patterns, " "), c.Baseline)
		for _, build := range workspace.ListBuilds(c.Configurations, patterns) {
			_, _ = fmt.Fprintf(stdout, "build %s [%s] over %s\n", build.Name, strings.Join(build.Env, " "),
				strings.Join(build.Patterns, " "))
		}
		return 0
	}
	file, err := Read(filepath.Join(root, c.Baseline))
	if err != nil {
		return c.fail(stderr, err)
	}
	rules, found, err := c.Collect(root, patterns)
	if err != nil {
		return c.fail(stderr, err)
	}
	if opts.Verbose {
		for _, finding := range found {
			_, _ = fmt.Fprintf(stdout, "%s [%s]\n", finding, finding.Key)
		}
	}
	switch {
	case opts.Diff != "":
		return c.diff(root, opts.Diff, found, stdout, stderr)
	case opts.Shrink:
		return c.shrink(root, file, found, opts.Yes, stdout, stderr)
	}
	problems := file.CheckRules(rules)
	if err := scope.Lint.CheckRules(c.Section, rules); c.Section != "" && err != nil {
		problems = append(problems, err.Error())
	}
	entries, found := c.report(file.Entries, found, stdout)
	over, stale := baselines.Compare(entries, found)
	for _, finding := range over {
		problems = append(problems, finding.String())
	}
	for _, entry := range stale {
		problems = append(problems, fmt.Sprintf("%s: stale entry %s: found %d; run `%s -shrink -yes`",
			c.Baseline, entry.Key, entry.Count, c.Name))
	}
	for _, problem := range problems {
		_, _ = fmt.Fprintln(stderr, problem)
	}
	if len(problems) > 0 {
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "%s: %d rules, %d findings, all in %s\n", c.Name, len(rules), len(found), c.Baseline)
	return 0
}

// Collect runs the check's analyzers in root over patterns, in each of its builds, and its Extra, and returns the rules
// they hold and what they found, files relative to root.
func (c Check) Collect(root string, patterns []string) ([]string, []baselines.Finding, error) {
	var rules []string
	var found []baselines.Finding
	if len(c.Analyzers) > 0 {
		dir, gowork, err := workspace.Resolve(root, c.Workspace)
		if err != nil {
			return nil, nil, err
		}
		builds := workspace.ListBuilds(c.Configurations, patterns, workspace.FormatEnv(gowork))
		found, err = MergeAcross(builds, func(build workspace.Build) ([]baselines.Finding, error) {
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

// MergeAcross runs run in each of builds and merges what they find, a finding two builds share counted once; an error
// names the build it came from.
func MergeAcross(builds []workspace.Build, run func(workspace.Build) ([]baselines.Finding, error)) ([]baselines.Finding, error) {
	var found []baselines.Finding
	for _, build := range builds {
		built, err := run(build)
		if err != nil {
			return nil, build.Wrap(err)
		}
		found = baselines.MergeDuplicates(append(found, built...))
	}
	return found, nil
}

// diff prints, per rule, the count in base's baseline (which equals what base found, since base's check passed) and
// the count now, then each key that grew or shrank.
func (c Check) diff(root, base string, found []baselines.Finding, stdout, stderr io.Writer) int {
	if _, err := git.ResolveCommitHash(root, base); err != nil {
		return c.fail(stderr, fmt.Errorf("%s is not a commit", base))
	}
	var before baselines.File
	if out, err := git.RunRaw(root, nil, "show", base+":"+c.Baseline); err == nil { // a base without the baseline is the check landing: nothing before
		if before, err = baselines.Parse(bytes.NewReader(out)); err != nil {
			return c.fail(stderr, fmt.Errorf("%s at %s: %w", c.Baseline, base, err))
		}
	}
	var now []baselines.Entry
	counts := map[baselines.Key]int{}
	for _, finding := range found {
		counts[finding.Key]++
	}
	for key, count := range counts {
		now = append(now, baselines.Entry{Key: key, Count: count})
	}
	_, _ = io.WriteString(stdout, Diff(before.Entries, now, base))
	return 0
}

// Diff describes how entries moved from before to now: per-rule totals, then each changed key.
func Diff(before, now []baselines.Entry, base string) string {
	totals := map[string][2]int{}
	counts := map[baselines.Key][2]int{}
	for _, entry := range before {
		t, k := totals[entry.Rule], counts[entry.Key]
		t[0] += entry.Count
		k[0] = entry.Count
		totals[entry.Rule], counts[entry.Key] = t, k
	}
	for _, entry := range now {
		t, k := totals[entry.Rule], counts[entry.Key]
		t[1] += entry.Count
		k[1] = entry.Count
		totals[entry.Rule], counts[entry.Key] = t, k
	}
	var b strings.Builder
	_, _ = fmt.Fprintf(&b, "since %s:\n", base)
	for _, rule := range slices.Sorted(maps.Keys(totals)) {
		if t := totals[rule]; t[0] != t[1] {
			_, _ = fmt.Fprintf(&b, "  %s: %d -> %d\n", rule, t[0], t[1])
		}
	}
	var changed []baselines.Entry
	for key, k := range counts {
		if k[0] != k[1] {
			changed = append(changed, baselines.Entry{Key: key, Count: k[1] - k[0]})
		}
	}
	for _, entry := range baselines.SortEntries(changed) {
		_, _ = fmt.Fprintf(&b, "  %+d %s\n", entry.Count, entry.Key)
	}
	if len(changed) == 0 {
		b.WriteString("  no change\n")
	}
	return b.String()
}

// report prints how the unjudged rules' findings moved from their entries, and returns the judged rules' entries
// and findings.
func (c Check) report(entries []baselines.Entry, found []baselines.Finding, stdout io.Writer) ([]baselines.Entry, []baselines.Finding) {
	if len(c.Unjudged) == 0 {
		return entries, found
	}
	unjudged := func(rule string) bool { return slices.Contains(c.Unjudged, rule) }
	var before, now []baselines.Entry
	counts := map[baselines.Key]int{}
	for _, entry := range entries {
		if unjudged(entry.Rule) {
			before = append(before, entry)
		}
	}
	for _, finding := range found {
		if unjudged(finding.Rule) {
			counts[finding.Key]++
		}
	}
	for key, count := range counts {
		now = append(now, baselines.Entry{Key: key, Count: count})
	}
	_, _ = fmt.Fprintf(stdout, "%s not judged yet (%s); ", strings.Join(c.Unjudged, " "), c.UnjudgedWhy)
	_, _ = io.WriteString(stdout, Diff(before, now, c.Baseline))
	entries = slices.DeleteFunc(slices.Clone(entries), func(e baselines.Entry) bool { return unjudged(e.Rule) })
	found = slices.DeleteFunc(slices.Clone(found), func(f baselines.Finding) bool { return unjudged(f.Rule) })
	return entries, found
}

func (c Check) shrink(root string, file baselines.File, found []baselines.Finding, yes bool, stdout, stderr io.Writer) int {
	var out bytes.Buffer
	entries, found := c.report(file.Entries, found, io.Discard)
	kept := slices.DeleteFunc(slices.Clone(file.Entries), func(e baselines.Entry) bool { return !slices.Contains(c.Unjudged, e.Rule) })
	shrunk := baselines.File{Rules: file.Rules, Entries: baselines.SortEntries(append(baselines.Shrink(entries, found), kept...))}
	if err := baselines.Format(&out, c.Header, shrunk); err != nil {
		return c.fail(stderr, err)
	}
	if !yes {
		_, _ = fmt.Fprintf(stdout, "would write %s (run with -yes to write it):\n%s", c.Baseline, out.String())
		return 0
	}
	if err := os.WriteFile(filepath.Join(root, c.Baseline), out.Bytes(), 0o644); err != nil {
		return c.fail(stderr, err)
	}
	_, _ = fmt.Fprintf(stdout, "wrote %s\n", c.Baseline)
	return 0
}

// Read parses the baseline at path.
func Read(path string) (baselines.File, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return baselines.File{}, err
	}
	file, err := baselines.Parse(bytes.NewReader(data))
	if err != nil {
		return baselines.File{}, fmt.Errorf("%s: %w", path, err)
	}
	return file, nil
}

func (c Check) fail(stderr io.Writer, err error) int {
	_, _ = fmt.Fprintf(stderr, "%s: %v\n", c.Name, err)
	return 2
}

func cutFirstLine(text string) string {
	line, _, _ := strings.Cut(text, "\n")
	return line
}
