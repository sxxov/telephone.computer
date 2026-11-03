package findings_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
)

func finding(rule, file, scope string) baselines.Finding {
	return baselines.Finding{Key: baselines.Key{Rule: rule, File: file, Scope: scope}, Pos: file + ":1:1", Message: "m"}
}

// check returns a check whose findings come from found alone, so no package is loaded.
func check(found ...baselines.Finding) findings.Check {
	return findings.Check{
		Name: "audit", Baseline: "baseline.txt", Header: "header",
		Extra: func(string) ([]string, []baselines.Finding, error) { return []string{"sizes", "catchall"}, found, nil },
	}
}

func run(t *testing.T, c findings.Check, baseline string, opts findings.Options) (code int, stdout, stderr, after string) {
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
	a, b := finding("sizes", "a.go", "F"), finding("catchall", "b.go", "G")
	cases := []struct {
		name     string
		found    []baselines.Finding
		baseline string
		code     int
		stderr   string
	}{
		{"as listed", []baselines.Finding{a, b, b}, baseline, 0, ""},
		{"a new finding fails", []baselines.Finding{a, b, b, finding("sizes", "c.go", "H")}, baseline, 1, "c.go:1:1: m (sizes)"},
		{"a fixed finding leaves a stale entry", []baselines.Finding{a, b}, baseline, 1, "stale entry catchall b.go#G: found 1"},
		{"a rule missing from the rules line fails", []baselines.Finding{a}, "rules: sizes\n1 sizes a.go#F\n", 1, "rule catchall runs"},
		{"a malformed baseline cannot run", nil, "1 sizes a.go#F\n", 2, "not on the rules line"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, _, stderr, _ := run(t, check(tc.found...), tc.baseline, findings.Options{})
			if code != tc.code || !strings.Contains(stderr, tc.stderr) {
				t.Fatalf("exit %d, stderr %q; want %d and %q", code, stderr, tc.code, tc.stderr)
			}
		})
	}
}

func TestShrink(t *testing.T) {
	c := check(finding("sizes", "a.go", "F"), finding("catchall", "b.go", "G"))
	code, stdout, _, after := run(t, c, baseline, findings.Options{Shrink: true})
	if code != 0 || after != baseline || !strings.Contains(stdout, "would write") {
		t.Fatalf("without -yes: exit %d, wrote %q, said %q; want a preview and no write", code, after, stdout)
	}
	code, _, _, after = run(t, c, baseline, findings.Options{Shrink: true, Yes: true})
	if want := "# header\nrules: catchall sizes\n1 sizes a.go#F\n1 catchall b.go#G\n"; code != 0 || after != want {
		t.Fatalf("with -yes: exit %d, wrote %q; want %q", code, after, want)
	}
}

func TestDryRunReadsNothing(t *testing.T) {
	code, stdout, _, _ := run(t, check(), "not a baseline", findings.Options{DryRun: true})
	if code != 0 || !strings.Contains(stdout, "baseline baseline.txt") {
		t.Fatalf("exit %d, said %q; want a plan and exit 0", code, stdout)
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
