package tools_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"go/types"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/workspace"
)

// The lint rules .golangci.yml adds, depguard's lists and forbidigo's patterns, report each mark in testdata/lint and
// nothing else. The fixture is a module laid out like the repository, core/, server/ and shared/ beside tools/, linted
// in a copy with the configuration at its root, where its ${config-path} globs expect it, in each build check:lint
// loads.
func TestLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.Installed("golangci-lint") {
		t.Fatal("golangci-lint is not on PATH; run the tests through mise")
	}
	// the fixture's folders, as go.work's modules
	patterns := workspace.Patterns([]string{"core", "server", "shared", "tools"})
	lint := func(dir string) ([]baselines.Finding, error) {
		// as check:lint runs it, through tools/cmd/work -configurations
		builds := workspace.Builds(workspace.Configurations, patterns, "GOWORK=off")
		return findings.Across(builds, func(build workspace.Build) ([]baselines.Finding, error) {
			return lintIn(t, dir, build.Env, build.Patterns)
		})
	}
	config := fixture.Outside(t, ".golangci.yml")
	fixture.Lint(t, filepath.Join("testdata", "lint"), driver.SlashWant, []string{config}, lint)
}

// The fixture's stand-in for telephone.computer/shared (testdata/lint/standin) copies the declarations of
// shared/logging that its cases call, the ones .golangci.yml's forbidigo pattern names by string. Each is one
// shared/logging declares, of the same type, with each method of the same signature: renaming Attrs or Err there
// fails here, rather than leaving the pattern matching nothing while the fixture passes against its copy.
func TestTheLintFixturesStandInDeclaresWhatSharedDeclares(t *testing.T) {
	t.Parallel()
	mode := packages.NeedName | packages.NeedTypes | packages.NeedSyntax | packages.NeedTypesInfo // from source
	shared, err := packages.Load(&packages.Config{Mode: mode}, scope.Root+"/shared/logging")
	if err != nil {
		t.Fatal(err)
	}
	copied, err := packages.Load(&packages.Config{Mode: mode, Dir: filepath.Join("testdata", "lint", "standin"),
		Env: append(os.Environ(), "GOWORK=off")}, "./logging")
	if err != nil {
		t.Fatal(err)
	}
	for _, pkg := range slices.Concat(shared, copied) {
		if len(pkg.Errors) > 0 || pkg.Types == nil {
			t.Fatalf("%s: %v", pkg.PkgPath, pkg.Errors)
		}
	}
	want, got := shared[0].Types.Scope(), copied[0].Types.Scope()
	for _, name := range got.Names() {
		standIn, declared := got.Lookup(name), want.Lookup(name)
		if declared == nil {
			t.Errorf("the stand-in declares %s, which shared/logging does not", name)
			continue
		}
		_, isType := standIn.(*types.TypeName)
		g, w := shape(standIn.Type()), shape(declared.Type())
		if isType { // a named type's name is the same in both: what it declares is its underlying type and methods
			g, w = shape(standIn.Type().Underlying()), shape(declared.Type().Underlying())
		}
		if g != w {
			t.Errorf("the stand-in's %s is %s; shared/logging's is %s", name, g, w)
		}
		named, ok := standIn.Type().(*types.Named)
		if !isType || !ok {
			continue
		}
		for method := range named.Methods() {
			real, _, _ := types.LookupFieldOrMethod(declared.Type(), true, declared.Pkg(), method.Name())
			if real == nil {
				t.Errorf("the stand-in's %s has %s, which shared/logging's does not", name, method.Name())
			} else if g, w := shape(method.Type()), shape(real.Type()); g != w {
				t.Errorf("the stand-in's %s.%s is %s; shared/logging's is %s", name, method.Name(), g, w)
			}
		}
	}
}

// shape is a type as Go writes it, with a signature's parameter names left out, which a copy need not keep.
func shape(t types.Type) string {
	sig, ok := t.(*types.Signature)
	if !ok {
		return types.TypeString(t, nil)
	}
	tuple := func(vars *types.Tuple) string {
		var each []string
		for v := range vars.Variables() {
			each = append(each, types.TypeString(v.Type(), nil))
		}
		return "(" + strings.Join(each, ", ") + ")"
	}
	return "func" + tuple(sig.Params()) + " " + tuple(sig.Results())
}

// depguard's content-path list names its packages in files globs, apart from scope.ContentPath. Each package of
// scope.ContentPath has its fixture package in testdata/lint, at its path in the repository, importing one package the
// list refuses, marked; so a package the globs miss leaves its mark unreported, and TestLintRulesOnTheFixture fails.
// A package off the content path, server/dump, marks none.
func TestEveryContentPathPackageHasARefusedImportInTheFixture(t *testing.T) {
	t.Parallel()
	want := map[string]bool{scope.Root + "/server/dump": false}
	for _, pkg := range scope.ContentPath {
		want[pkg] = true
	}
	for pkg, refused := range want {
		dir := filepath.Join("testdata", "lint", filepath.FromSlash(strings.TrimPrefix(pkg, scope.Root+"/")))
		marked, err := refusedImports(dir)
		if err != nil {
			t.Fatal(err)
		}
		if (marked > 0) != refused {
			t.Errorf("%s: %d imports in %s marked as refused by depguard's content-path list, want some: %v", pkg,
				marked, dir, refused)
		}
	}
}

// refusedImports counts the marks in dir's files but its tests that name depguard's content-path list. depguard
// reports only at an import, so each such mark is on an import line.
func refusedImports(dir string) (int, error) {
	marks, err := driver.ReadMarks(dir, ".go", driver.SlashWant)
	if err != nil {
		return 0, err
	}
	marked := 0
	for at, pattern := range marks {
		file, _, _ := strings.Cut(at, ":")
		if !strings.HasSuffix(file, "_test.go") && strings.Contains(pattern.String(), "content-path") {
			marked++
		}
	}
	return marked, nil
}

// lintIn runs golangci-lint over patterns in dir with env added, as check:lint does, and returns its issues.
func lintIn(t *testing.T, dir string, env, patterns []string) ([]baselines.Finding, error) {
	args := append([]string{"run", "--allow-parallel-runners", "--output.json.path=stdout"}, patterns...)
	out, err := command.Output(t.Context(), command.Spec{Dir: dir, Env: env},
		"golangci-lint", args...)
	var failed *command.Error
	if err != nil && (!errors.As(err, &failed) || failed.ExitCode() != 1) { // 1: it found issues
		return nil, err
	}
	var report struct {
		Issues []struct {
			FromLinter, Text string
			Pos              struct {
				Filename     string
				Line, Column int
			}
		}
	}
	if err := json.NewDecoder(bytes.NewReader(out)).Decode(&report); err != nil { // its counts follow the report
		return nil, fmt.Errorf("read golangci-lint's report: %w\n%s", err, out)
	}
	var found []baselines.Finding
	for _, issue := range report.Issues {
		pos := filepath.ToSlash(issue.Pos.Filename) + ":" + strconv.Itoa(issue.Pos.Line)
		found = append(found, baselines.Finding{Pos: pos, Message: issue.FromLinter + ": " + issue.Text})
	}
	return found, nil
}
