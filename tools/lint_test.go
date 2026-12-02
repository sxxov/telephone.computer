package tools_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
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
// nothing else. The fixture is a module laid out like the repository, core/, server/ and shared/ beside tools/, linted
// in a copy with the configuration at its root, where its ${config-path} globs expect it, in each build check:lint
// loads.
func TestLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.IsInstalled("golangci-lint") {
		t.Fatal("golangci-lint is not on PATH; run the tests through mise")
	}
	// the fixture's folders, as go.work's modules
	patterns := workspace.ListPatterns([]string{"core", "server", "shared", "tools"})
	lint := func(dir string) ([]baselines.Finding, error) {
		// as check:lint runs it, through tools/cmd/work -configurations
		builds := workspace.ListBuilds(workspace.Configurations, patterns, "GOWORK=off")
		return findings.MergeAcross(builds, func(build workspace.Build) ([]baselines.Finding, error) {
			return lintIn(t, dir, build.Env, build.Patterns)
		})
	}
	config := fixture.FindOutside(t, ".golangci.yml")
	fixture.Lint(t, filepath.Join("testdata", "lint"), driver.SlashMark, []string{config}, lint)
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
		marked, err := countRefusedImports(dir)
		if err != nil {
			t.Fatal(err)
		}
		if (marked > 0) != refused {
			t.Errorf("%s: %d imports in %s marked as refused by depguard's content-path list, want some: %v", pkg,
				marked, dir, refused)
		}
	}
}

// countRefusedImports counts the marks in dir's files but its tests that name depguard's content-path list. depguard
// reports only at an import, so each such mark is on an import line.
func countRefusedImports(dir string) (int, error) {
	marks, err := driver.ReadMarks(dir, ".go", driver.SlashMark)
	if err != nil {
		return 0, err
	}
	marked := 0
	for at, patterns := range marks {
		file, _, _ := strings.Cut(at, ":")
		for _, pattern := range patterns {
			if !strings.HasSuffix(file, "_test.go") && strings.Contains(pattern.String(), "content-path") {
				marked++
			}
		}
	}
	return marked, nil
}

// lintIn runs golangci-lint over patterns in dir with env added, as check:lint does, and returns its issues: every
// one, though check:lint shows only the first at a line (--uniq-by-line), so that each line's findings meet its marks
// one to one.
func lintIn(t *testing.T, dir string, env, patterns []string) ([]baselines.Finding, error) {
	args := append([]string{"run", "--allow-parallel-runners", "--uniq-by-line=false", "--output.json.path=stdout"},
		patterns...)
	out, err := command.CaptureOutput(t.Context(), command.Spec{Dir: dir, Env: env},
		"golangci-lint", args...)
	var failed *command.Error
	if err != nil && (!errors.As(err, &failed) || failed.ReadExitCode() != 1) { // 1: it found issues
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
