package tools_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/command"
)

// The lint rules .golangci.yml adds, depguard's lists and forbidigo's patterns, report each mark in testdata/lint and
// nothing else. The fixture is a module laid out like the repository, core/ beside tools/, linted in a copy with the
// configuration at its root, where its ${config-path} globs expect it.
func TestLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.Installed("golangci-lint") {
		t.Fatal("golangci-lint is not on PATH; run the tests through mise")
	}
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS(filepath.Join("testdata", "lint"))); err != nil {
		t.Fatal(err)
	}
	config, err := os.ReadFile(filepath.Join("..", ".golangci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".golangci.yml"), config, 0o600); err != nil {
		t.Fatal(err)
	}
	marks, err := driver.ReadMarks(dir, ".go", regexp.MustCompile(`// want "([^"]*)"`))
	if err != nil {
		t.Fatal(err)
	}
	if len(marks) == 0 {
		t.Fatal("testdata/lint marks no finding")
	}
	out, err := command.Output(t.Context(), command.Spec{Dir: dir, Env: []string{"GOWORK=off"}},
		"golangci-lint", "run", "--allow-parallel-runners", "--output.json.path=stdout", "./...") // beside check:lint
	var failed *command.Error
	if err != nil && (!errors.As(err, &failed) || failed.ExitCode() != 1) { // 1: it found issues
		t.Fatal(err)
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
		t.Fatalf("read golangci-lint's report: %v\n%s", err, out)
	}
	var found []baselines.Finding
	for _, issue := range report.Issues {
		pos := filepath.ToSlash(issue.Pos.Filename) + ":" + strconv.Itoa(issue.Pos.Line)
		found = append(found, baselines.Finding{Pos: pos, Message: issue.FromLinter + ": " + issue.Text})
	}
	for _, problem := range marks.Compare(found) {
		t.Error(problem)
	}
}
