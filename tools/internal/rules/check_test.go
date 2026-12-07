package rules_test

import (
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/rules"
	"telephone.computer/tools/internal/workspace"
)

func makeFinding(rule, file string) findings.Finding {
	return findings.Finding{Rule: rule, Pos: file + ":1:1", Message: "m"}
}

// makeCheck returns a check whose findings come from found alone, so no package is loaded.
func makeCheck(found ...findings.Finding) rules.Check {
	return rules.Check{
		Name:  "audit",
		Extra: func(string) ([]string, []findings.Finding, error) { return []string{"sizes", "catchall"}, found, nil },
	}
}

func runCheck(c rules.Check, opts rules.Options) (code int, stdout, stderr string) {
	var out, errs strings.Builder
	code = c.Run("", []string{"./..."}, opts, &out, &errs)
	return code, out.String(), errs.String()
}

// Nothing found passes; any finding fails, each named, since no list keeps an old one.
func TestRunFailsOnAnyFinding(t *testing.T) {
	t.Parallel()
	if code, stdout, stderr := runCheck(makeCheck(), rules.Options{}); code != 0 || stdout != "audit: 2 rules, no findings\n" {
		t.Fatalf("with nothing found: exit %d, said %q, %q; want a pass", code, stdout, stderr)
	}
	a, b := makeFinding("sizes", "a.go"), makeFinding("catchall", "b.go")
	code, _, stderr := runCheck(makeCheck(a, b), rules.Options{})
	if want := "a.go:1:1: m (sizes)\nb.go:1:1: m (catchall)\n"; code != 1 || stderr != want {
		t.Fatalf("with two findings: exit %d, said %q; want exit 1 and %q", code, stderr, want)
	}
}

// A dry run prints the plan and judges nothing; a verbose run prints it and judges.
func TestRunPrintsThePlan(t *testing.T) {
	t.Parallel()
	failing := makeCheck(makeFinding("sizes", "a.go"))
	code, stdout, stderr := runCheck(failing, rules.Options{DryRun: true})
	if code != 0 || !strings.Contains(stdout, "patterns ./..., tests included") || stderr != "" {
		t.Fatalf("dry run: exit %d, said %q, %q; want the plan and exit 0", code, stdout, stderr)
	}
	code, stdout, _ = runCheck(failing, rules.Options{Verbose: true})
	if code != 1 || !strings.Contains(stdout, "patterns ./...") {
		t.Fatalf("verbose run: exit %d, said %q; want the plan and exit 1", code, stdout)
	}
}

// files reports each file it is shown, at its package clause.
var files = &analysis.Analyzer{
	Name: "files",
	Doc:  "reports every file",
	Run: func(pass *analysis.Pass) (any, error) {
		for _, file := range pass.Files {
			pass.Reportf(file.Package, "seen")
		}
		return nil, nil
	},
}

// Each configuration loads the patterns in its modules, in its environment, and a file two builds share counts once:
// a Linux file is analysed only by a Linux configuration.
func TestConfigurations(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"go.work":              "go 1.27.0\n\nuse (\n\t./core\n\t./server\n)\n",
		"core/go.mod":          "module telephone.computer/core\n\ngo 1.27.0\n",
		"core/core.go":         "package core\n",
		"core/core_linux.go":   "package core\n",
		"server/go.mod":        "module telephone.computer/server\n\ngo 1.27.0\n",
		"server/server.go":     "package server\n",
		"server/drop_linux.go": "package server\n",
	})
	c := rules.Check{Name: "analyze", Analyzers: []*analysis.Analyzer{files},
		Configurations: []workspace.Configuration{
			{Name: "host", Env: []string{"GOOS=darwin"}},
			{Name: "linux", Env: []string{"GOOS=linux", "CGO_ENABLED=0"}, Modules: []string{"server"}},
		}}
	_, found, err := c.Collect(root, []string{"./core/...", "./server/..."})
	var got []string
	for _, finding := range found {
		got = append(got, finding.Pos)
	}
	want := []string{"core/core.go:1:1", "server/server.go:1:1", "server/drop_linux.go:1:1"}
	if err != nil || !slices.Equal(got, want) {
		t.Fatalf("Collect found %v, %v; want %v", got, err, want)
	}
}
