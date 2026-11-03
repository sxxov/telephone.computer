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
)

// The lint rules .golangci.yml adds, depguard's lists and forbidigo's patterns, report each mark in testdata/lint and
// nothing else. The fixture is a module laid out like the repository, core/ beside tools/, linted in a copy with the
// configuration at its root, where its ${config-path} globs expect it.
func TestLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.Installed("golangci-lint") {
		t.Fatal("golangci-lint is not on PATH; run the tests through mise")
	}
	lint := func(dir string) ([]baselines.Finding, error) {
		out, err := command.Output(t.Context(), command.Spec{Dir: dir, Env: []string{"GOWORK=off"}},
			"golangci-lint", "run", "--allow-parallel-runners", "--output.json.path=stdout", "./...") // as check:lint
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
	config := filepath.Join("..", ".golangci.yml")
	fixture.Lint(t, filepath.Join("testdata", "lint"), driver.SlashWant, []string{config}, lint)
}
