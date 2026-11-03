package tools_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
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
		var found []baselines.Finding
		// as check:lint runs it, through tools/cmd/work -configurations
		for _, build := range workspace.Builds(workspace.Configurations, patterns, "GOWORK=off") {
			built, err := lintIn(t, dir, build.Env, build.Patterns)
			if err != nil {
				return nil, build.Wrap(err)
			}
			found = baselines.Unique(append(found, built...))
		}
		return found, nil
	}
	config := filepath.Join("..", ".golangci.yml")
	fixture.Lint(t, filepath.Join("testdata", "lint"), driver.SlashWant, []string{config}, lint)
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
