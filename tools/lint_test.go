package tools_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"go/parser"
	"go/token"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/workspace"
)

// The lint rules .golangci.yml adds, depguard's lists and forbidigo's patterns, report each mark in testdata/lint and
// nothing else. The fixture is a module laid out like the repository, core/ and server/ beside tools/, linted in a copy
// with the configuration at its root, where its ${config-path} globs expect it, in each build check:lint loads.
func TestLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.Installed("golangci-lint") {
		t.Fatal("golangci-lint is not on PATH; run the tests through mise")
	}
	patterns := workspace.Patterns([]string{"core", "server", "tools"}) // the fixture's folders, as go.work's modules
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

// refusedImports counts the imports dir's files but its tests mark as refused by depguard's content-path list.
func refusedImports(dir string) (int, error) {
	files, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		return 0, err
	}
	fset, marked := token.NewFileSet(), 0
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, name, nil, parser.ImportsOnly|parser.ParseComments)
		if err != nil {
			return 0, err
		}
		for _, group := range file.Comments {
			text := group.Text()
			for _, spec := range file.Imports {
				if fset.Position(spec.End()).Line == fset.Position(group.Pos()).Line && strings.Contains(text, "want") &&
					strings.Contains(text, "'content-path'") {
					marked++
				}
			}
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
