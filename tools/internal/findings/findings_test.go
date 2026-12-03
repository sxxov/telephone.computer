package findings_test

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/workspace"
)

func makeFinding(rule, file, scope string) baselines.Finding {
	return baselines.Finding{Key: baselines.Key{Rule: rule, File: file, Scope: scope}, Pos: file + ":1:1", Message: "m"}
}

// makeCheck returns a check whose findings come from found alone, so no package is loaded.
func makeCheck(found ...baselines.Finding) findings.Check {
	return findings.Check{
		Name: "audit", Baseline: "baseline.txt", Header: "header",
		Extra: func(string) ([]string, []baselines.Finding, error) { return []string{"sizes", "catchall"}, found, nil },
	}
}

func runCheck(t *testing.T, c findings.Check, baseline string, opts findings.Options) (code int, stdout, stderr, after string) {
	t.Helper()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"baseline.txt": baseline})
	var out, errs strings.Builder
	code = c.Run(root, []string{"./..."}, opts, &out, &errs)
	data, err := os.ReadFile(filepath.Join(root, "baseline.txt"))
	if err != nil {
		t.Fatal(err)
	}
	return code, out.String(), errs.String(), string(data)
}

const baseline = "rules: catchall sizes\n1 sizes a.go#F\n2 catchall b.go#G\n"

func TestRun(t *testing.T) {
	a, b := makeFinding("sizes", "a.go", "F"), makeFinding("catchall", "b.go", "G")
	cases := []struct {
		name     string
		found    []baselines.Finding
		baseline string
		code     int
		stderr   string
	}{
		{"as listed", []baselines.Finding{a, b, b}, baseline, 0, ""},
		{"a new finding fails", []baselines.Finding{a, b, b, makeFinding("sizes", "c.go", "H")}, baseline, 1, "c.go:1:1: m (sizes)"},
		{"a fixed finding leaves a stale entry", []baselines.Finding{a, b}, baseline, 1, "stale entry catchall b.go#G: found 1"},
		{"a rule missing from the rules line holds nothing", []baselines.Finding{a}, "rules: sizes\n1 sizes a.go#F\n", 0, ""},
		{"a finding of a rule missing from the rules line fails", []baselines.Finding{a, b}, "rules: sizes\n1 sizes a.go#F\n", 1, "b.go:1:1: m (catchall)"},
		{"a rule on the rules line that does not run fails", []baselines.Finding{a}, "rules: gone sizes\n1 sizes a.go#F\n", 1, "rule gone is"},
		{"a malformed baseline cannot run", nil, "1 sizes a.go#F\n", 2, "not on the rules line"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, _, stderr, _ := runCheck(t, makeCheck(tc.found...), tc.baseline, findings.Options{})
			if code != tc.code || !strings.Contains(stderr, tc.stderr) {
				t.Fatalf("exit %d, stderr %q; want %d and %q", code, stderr, tc.code, tc.stderr)
			}
		})
	}
}

func TestUnjudgedRulesReportWithoutFailing(t *testing.T) {
	a, b := makeFinding("sizes", "a.go", "F"), makeFinding("catchall", "b.go", "G")
	c := makeCheck(a, b, b, b, makeFinding("catchall", "c.go", "H"))
	c.Unjudged, c.UnjudgedWhy = []string{"catchall"}, "the ruling"
	code, stdout, stderr, _ := runCheck(t, c, baseline, findings.Options{})
	if code != 0 || !strings.Contains(stdout, "catchall not judged yet (the ruling)") ||
		!strings.Contains(stdout, "catchall: 2 -> 4") || !strings.Contains(stdout, "+1 catchall c.go#H") {
		t.Fatalf("exit %d, stdout %q, stderr %q; want 0 and the unjudged rule's diff", code, stdout, stderr)
	}
	c = makeCheck(b)
	c.Unjudged = []string{"catchall"}
	if code, _, stderr, _ := runCheck(t, c, baseline, findings.Options{}); code != 1 || !strings.Contains(stderr, "stale entry sizes") {
		t.Fatalf("exit %d, stderr %q; want the judged rule's stale entry to fail", code, stderr)
	}
	c = makeCheck(a, b)
	c.Unjudged = []string{"catchall"}
	if code, _, _, after := runCheck(t, c, baseline, findings.Options{Shrink: true, Yes: true}); code != 0 ||
		after != "# header\n"+baseline {
		t.Fatalf("shrink: exit %d, wrote %q; want the unjudged entry kept", code, after)
	}
}

func TestShrink(t *testing.T) {
	c := makeCheck(makeFinding("sizes", "a.go", "F"), makeFinding("catchall", "b.go", "G"))
	code, stdout, _, after := runCheck(t, c, baseline, findings.Options{Shrink: true})
	if code != 0 || after != baseline || !strings.Contains(stdout, "would write") {
		t.Fatalf("without -yes: exit %d, wrote %q, said %q; want a preview and no write", code, after, stdout)
	}
	code, _, _, after = runCheck(t, c, baseline, findings.Options{Shrink: true, Yes: true})
	if want := "# header\nrules: catchall sizes\n1 sizes a.go#F\n1 catchall b.go#G\n"; code != 0 || after != want {
		t.Fatalf("with -yes: exit %d, wrote %q; want %q", code, after, want)
	}
}

func TestDryRunReadsNothing(t *testing.T) {
	code, stdout, _, _ := runCheck(t, makeCheck(), "not a baseline", findings.Options{DryRun: true})
	if code != 0 || !strings.Contains(stdout, "baseline baseline.txt") {
		t.Fatalf("exit %d, said %q; want a plan and exit 0", code, stdout)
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
		"baseline.txt":         "rules: files\n1 files core/core.go#\n1 files server/server.go#\n1 files server/drop_linux.go#\n",
	})
	c := findings.Check{Name: "analyze", Baseline: "baseline.txt", Analyzers: []*analysis.Analyzer{files},
		Configurations: []workspace.Configuration{
			{Name: "host", Env: []string{"GOOS=darwin"}},
			{Name: "linux", Env: []string{"GOOS=linux", "CGO_ENABLED=0"}, Modules: []string{"server"}},
		}}
	var out, errs strings.Builder
	if code := c.Run(root, nil, findings.Options{}, &out, &errs); code != 0 {
		t.Fatalf("exit %d: %s%s", code, out.String(), errs.String())
	}
	c.Configurations = c.Configurations[:1]
	errs.Reset()
	if code := c.Run(root, nil, findings.Options{}, &out, &errs); code != 1 || !strings.Contains(errs.String(), "server/drop_linux.go") {
		t.Fatalf("with the host's build alone: exit %d, %s; want server/drop_linux.go stale", code, errs.String())
	}
}

// MergeAcross runs each build in turn, counts a finding two builds share once, and names the build that failed.
func TestAcross(t *testing.T) {
	t.Parallel()
	builds := []workspace.Build{{Name: "host"}, {Name: "server"}}
	shared, linux := makeFinding("files", "server/server.go", ""), makeFinding("files", "server/drop_linux.go", "")
	got, err := findings.MergeAcross(builds, func(build workspace.Build) ([]baselines.Finding, error) {
		if build.Name == "server" {
			return []baselines.Finding{shared, linux}, nil
		}
		return []baselines.Finding{shared}, nil
	})
	if want := []baselines.Finding{shared, linux}; err != nil || !slices.Equal(got, want) {
		t.Fatalf("MergeAcross = %v, %v; want %v", got, err, want)
	}
	_, err = findings.MergeAcross(builds, func(build workspace.Build) ([]baselines.Finding, error) {
		return nil, errors.New("no")
	})
	if err == nil || err.Error() != "the host build: no" {
		t.Errorf("Across's error = %v, want the host build's", err)
	}
}

func TestDiff(t *testing.T) {
	key := func(rule, file string) baselines.Key { return baselines.Key{Rule: rule, File: file, Scope: "F"} }
	before := []baselines.Entry{{Key: key("sizes", "a.go"), Count: 2}, {Key: key("catchall", "b.go"), Count: 1}}
	now := []baselines.Entry{{Key: key("sizes", "a.go"), Count: 1}, {Key: key("catchall", "b.go"), Count: 1},
		{Key: key("catchall", "c.go"), Count: 1}}
	got := findings.Diff(before, now, "main")
	want := "since main:\n  catchall: 1 -> 2\n  sizes: 2 -> 1\n  -1 sizes a.go#F\n  +1 catchall c.go#F\n"
	if got != want {
		t.Fatalf("Diff =\n%s\nwant\n%s", got, want)
	}
	if got := findings.Diff(before, before, "main"); !strings.HasSuffix(got, "no change\n") {
		t.Fatalf("Diff of no change = %q", got)
	}
}
