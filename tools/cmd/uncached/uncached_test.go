package main

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
)

// formatLoad returns a test file of package pkg that imports go/packages as spec does and declares body.
func formatLoad(pkg, spec, body string) string {
	return "package " + pkg + "\n\nimport (\n\t\"sync\"\n\t\"testing\"\n\n\t" + spec + "\n)\n\nvar _ sync.Map\n\n" +
		"var _ testing.T\n\n" + body + "\n"
}

// module is a module whose tests load packages each way ListLoading follows, beside tests that load nothing, a test
// that loads through code outside the test files, which is not followed, and files go list leaves out. Its go/packages
// is a stand-in, so go list loads it offline.
var module = map[string]string{
	"go.mod": "module m\n\ngo 1.27.0\n\nrequire golang.org/x/tools v0.0.0\n\n" +
		"replace golang.org/x/tools => ./xtools\n",
	"xtools/go.mod": "module golang.org/x/tools\n\ngo 1.27.0\n",
	"xtools/go/packages/packages.go": "package packages\n\ntype Package struct{}\n\n" +
		"func Load(any, ...string) ([]*Package, error) { return nil, nil }\n",
	"direct_test.go": formatLoad("m", `"golang.org/x/tools/go/packages"`,
		"func TestDirect(t *testing.T) { _, _ = packages.Load(nil) }\n\n"+
			"func TestAlone(t *testing.T) {}\n\n"+
			"func Testlower(t *testing.T) { _, _ = packages.Load(nil) } // no test: lower case after Test\n\n"+
			"func TestMain(m *testing.M) { _, _ = packages.Load(nil) }"),
	"a/once_test.go": formatLoad("a_test", `load "golang.org/x/tools/go/packages"`,
		"var loaded = sync.OnceValues(func() ([]*load.Package, error) { return load.Load(nil) })\n\n"+
			"func helper() { _, _ = loaded() }\n\n"+
			"func TestThroughAVar(t *testing.T) { _, _ = loaded() }\n\n"+
			"func TestThroughAHelper(t *testing.T) { helper() }"),
	"a/other_test.go": "package a_test\n\nimport (\n\t\"testing\"\n\n\t\"m/a\"\n)\n\n" +
		"func TestInAnotherFile(t *testing.T) { helper() }\n\nfunc TestThroughCode(t *testing.T) { a.Packages() }\n",
	"a/a.go": "package a\n\nimport \"golang.org/x/tools/go/packages\"\n\n" +
		"func Packages() { _, _ = packages.Load(nil) }\n",
	"a/never_test.go": "//go:build never\n\n" + formatLoad("a", `"golang.org/x/tools/go/packages"`,
		"func TestNeverBuilt(t *testing.T) { _, _ = packages.Load(nil) }"),
	"dot/dot_test.go": formatLoad("dot", `. "golang.org/x/tools/go/packages"`,
		"func TestDot(t *testing.T) { _, _ = Load(nil) }\n\n"+
			"func TestDotSelector(t *testing.T) { var m sync.Map; m.Load(1); _ = Package{} }"),
	"raw/raw_test.go": formatLoad("raw", "p `golang.org/x/tools/go/packages`",
		"func TestRaw(t *testing.T) { _, _ = p.Load(nil) }"),
	"b/b_test.go": "package b\n\nimport \"testing\"\n\nfunc Load() {}\n\nfunc TestOwnLoad(t *testing.T) { Load() }\n",
	"testdata/x/x_test.go": formatLoad("x", `"golang.org/x/tools/go/packages"`,
		"func TestFixture(t *testing.T) { _, _ = packages.Load(nil) }"),
	"_hidden/h_test.go": formatLoad("h", `"golang.org/x/tools/go/packages"`,
		"func TestHidden(t *testing.T) { _, _ = packages.Load(nil) }"),
	"nested/go.mod": "module nested\n\ngo 1.27.0\n",
	"nested/n_test.go": formatLoad("n", `"golang.org/x/tools/go/packages"`,
		"func TestNested(t *testing.T) { _, _ = packages.Load(nil) }"),
}

// A test loads when it calls packages.Load, under any name the file gives the package, written as a raw string or
// imported with a dot, or names a declaration of its package's test files that loads, in any of them. TestMain, a
// function go test does not run as a test, a selector named Load under a dot import, code outside the test files and a
// Load of the package's own are not followed, and go list leaves out a file the build excludes, testdata/, _hidden/
// and a nested module.
func TestLoadingFindsTheTestsThatLoadPackages(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, module)
	got, err := ListLoading(t.Context(), dir, driver.MakeFixtureEnv(), "./...")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string][]string{
		"m":     {"TestDirect"},
		"m/a":   {"TestInAnotherFile", "TestThroughAHelper", "TestThroughAVar"},
		"m/dot": {"TestDot"},
		"m/raw": {"TestRaw"},
	}
	if !maps.EqualFunc(got, want, slices.Equal) {
		t.Errorf("ListLoading = %v; want %v", got, want)
	}
}

// loadingRun is the go test command a run over module builds, with a -timeout of 2 minutes.
var loadingRun = []string{"go", "test", "-count=1", "-timeout=2m0s", "-run",
	"^(TestDirect|TestDot|TestInAnotherFile|TestRaw|TestThroughAHelper|TestThroughAVar)$", "m", "m/a", "m/dot", "m/raw"}

// The loading tests run in one go test, uncached, by their names and their packages' import paths, with the -timeout
// the task passes; -dry-run prints that command and runs nothing. With no -timeout, or no loading test, nothing runs.
func TestRunsTheLoadingTestsUncached(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, module)
	want := loadingRun
	for _, tc := range []struct {
		name            string
		dryRun, verbose bool
		ran             int
	}{
		{name: "run", ran: 1},
		{name: "verbose", verbose: true, ran: 1},
		{name: "dry run", dryRun: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var ran []fixture.RunnerCall
			var stdout, stderr strings.Builder
			r := Run{Dir: dir, Env: driver.MakeFixtureEnv(), Patterns: []string{"./..."}, Timeout: 2 * time.Minute,
				DryRun: tc.dryRun, Verbose: tc.verbose}
			code := r.run(t.Context(), fixture.FakeRunner(t, &ran), &stdout, &stderr)
			if code != 0 || len(ran) != tc.ran || tc.ran == 1 && (!slices.Equal(ran[0].Args, want) || ran[0].Dir != dir) {
				t.Errorf("run = %d (%s), running %v; want 0, running %q in %s %d times", code, stderr.String(), ran,
					want, dir, tc.ran)
			}
			line := command.FormatLine(want...) + "\n"
			if printed := tc.dryRun || tc.verbose; printed && stdout.String() != line || !printed && stdout.Len() > 0 {
				t.Errorf("run printed %q; want %q, or nothing without -dry-run or -verbose", stdout.String(), line)
			}
		})
	}
	for _, tc := range []struct {
		name    string
		files   map[string]string
		timeout time.Duration
		code    int
	}{
		{name: "no -timeout", files: module, code: 2},
		{name: "no loading test", files: map[string]string{"go.mod": "module m\n\ngo 1.27.0\n",
			"b/b_test.go": module["b/b_test.go"]}, timeout: time.Minute},
	} {
		t.Run(tc.name, func(t *testing.T) {
			other := t.TempDir()
			fixture.Write(t, other, tc.files)
			var ran []fixture.RunnerCall
			var out strings.Builder
			r := Run{Dir: other, Env: driver.MakeFixtureEnv(), Patterns: []string{"./..."}, Timeout: tc.timeout}
			if code := r.run(t.Context(), fixture.FakeRunner(t, &ran), &out, &out); code != tc.code || len(ran) != 0 {
				t.Errorf("run = %d, running %v, printing %q; want %d, nothing run", code, ran, out.String(), tc.code)
			}
		})
	}
}

// fakeFailing returns record (fixture.FakeRunner), which then fails each command, as go test exits when a test fails.
func fakeFailing(record command.Runner) command.Runner {
	return func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		if err := record(ctx, spec, name, args...); err != nil {
			return err
		}
		return errors.New("exit status 1")
	}
}

// A failing go test fails the run, which ran it once, as it built it.
func TestAFailingTestFailsTheRun(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, module)
	var ran []fixture.RunnerCall
	var out strings.Builder
	r := Run{Dir: dir, Env: driver.MakeFixtureEnv(), Patterns: []string{"./..."}, Timeout: 2 * time.Minute}
	if code := r.run(t.Context(), fakeFailing(fixture.FakeRunner(t, &ran)), &out, &out); code != 1 || len(ran) != 1 ||
		!slices.Equal(ran[0].Args, loadingRun) || ran[0].Dir != dir {
		t.Errorf("run with a failing go test = %d (%s), running %v; want 1, running %q in %s once", code, out.String(),
			ran, loadingRun, dir)
	}
}
