package tools_test

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
)

var swiftWant = regexp.MustCompile(`// want "([^"]*)"`)

// The SwiftLint configuration, ios/.swiftlint.yml, reports each literal in testdata/swiftlint's feature module at its
// want mark, and nothing else: not in DesignSystem, not in a comment or a string, not what a feature may write. The
// fixture is linted in a copy with the configuration beside it, as check:swiftlint lints ios/, because SwiftLint
// lints only the configuration's own included folders.
func TestSwiftLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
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
	lint := exec.CommandContext(t.Context(), "swiftlint", "lint", "--strict", "--quiet", "--no-cache",
		"--reporter", "json", "--config", filepath.Join(dir, ".swiftlint.yml"))
	lint.Dir = dir
	out, err := lint.Output()
	if exit := (*exec.ExitError)(nil); errors.As(err, &exit) && exit.ExitCode() == 2 {
		err = nil // SwiftLint exits 2 when it found a serious violation, as the marks expect
	}
	if err != nil {
		t.Fatalf("swiftlint: %v (run the test through mise, which puts the pinned swiftlint on PATH)", err)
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
