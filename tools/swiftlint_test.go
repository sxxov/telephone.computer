package tools_test

import (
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

var swiftWant = regexp.MustCompile(`// want "([^"]*)"`)

// The SwiftLint configuration, ios/.swiftlint.yml, reports each literal in testdata/swiftlint's feature module at its
// want mark, and nothing else: not in DesignSystem, not in a comment or a string, not what a feature may write. The
// fixture is linted in a copy with the configuration beside it, as check:swiftlint lints ios/, because SwiftLint
// lints only the configuration's own included folders.
func TestSwiftLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.Installed("swiftlint") {
		t.Fatal("swiftlint is not on PATH; run the tests through mise")
	}
	dir, err := filepath.EvalSymlinks(t.TempDir()) // SwiftLint names files by their real path
	if err != nil {
		t.Fatal(err)
	}
	if err := os.CopyFS(dir, os.DirFS(filepath.Join("testdata", "swiftlint"))); err != nil {
		t.Fatal(err)
	}
	config, err := os.ReadFile(filepath.Join("..", "ios", ".swiftlint.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".swiftlint.yml"), config, 0o600); err != nil {
		t.Fatal(err)
	}
	marks, err := driver.ReadMarks(dir, ".swift", swiftWant)
	if err != nil {
		t.Fatal(err)
	}
	if len(marks) == 0 {
		t.Fatal("testdata/swiftlint marks no finding")
	}
	out, err := command.Output(t.Context(), command.Spec{Dir: dir}, "swiftlint", "lint", "--strict", "--quiet",
		"--no-cache", "--reporter", "json", "--config", filepath.Join(dir, ".swiftlint.yml")) // beside check:swiftlint
	var failed *command.Error
	if err != nil && (!errors.As(err, &failed) || failed.ExitCode() != 2) { // 2: it found a serious violation
		t.Fatal(err)
	}
	var violations []struct {
		File   string `json:"file"`
		Line   int    `json:"line"`
		Reason string `json:"reason"`
		Rule   string `json:"rule_id"`
	}
	if err := json.Unmarshal(out, &violations); err != nil {
		t.Fatalf("reading swiftlint's report: %v\n%s", err, out)
	}
	found := make([]baselines.Finding, 0, len(violations))
	for _, v := range violations {
		rel, err := filepath.Rel(dir, v.File)
		if err != nil {
			t.Fatal(err)
		}
		found = append(found, baselines.Finding{
			Pos:     filepath.ToSlash(rel) + ":" + strconv.Itoa(v.Line),
			Message: v.Reason + " (" + v.Rule + ")",
		})
	}
	for _, problem := range marks.Compare(found) {
		t.Error(problem)
	}
}
