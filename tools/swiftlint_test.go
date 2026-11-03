package tools_test

import (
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

// The SwiftLint configuration, ios/.swiftlint.yml, reports each literal in testdata/swiftlint's feature module at its
// want mark, and nothing else: not in DesignSystem, not in a comment or a string, not what a feature may write. The
// fixture is linted in a copy with the configuration beside it, as check:swiftlint lints ios/, because SwiftLint
// lints only the configuration's own included folders.
func TestSwiftLintRulesOnTheFixture(t *testing.T) {
	t.Parallel()
	if !command.Installed("swiftlint") {
		t.Fatal("swiftlint is not on PATH; run the tests through mise")
	}
	lint := func(dir string) ([]baselines.Finding, error) {
		out, err := command.Output(t.Context(), command.Spec{Dir: dir}, "swiftlint", "lint", "--strict", "--quiet",
			"--no-cache", "--reporter", "json", "--config", filepath.Join(dir, ".swiftlint.yml")) // as check:swiftlint
		var failed *command.Error
		if err != nil && (!errors.As(err, &failed) || failed.ExitCode() != 2) { // 2: it found a serious violation
			return nil, err
		}
		var violations []struct {
			File   string `json:"file"`
			Line   int    `json:"line"`
			Reason string `json:"reason"`
			Rule   string `json:"rule_id"`
		}
		if err := json.Unmarshal(out, &violations); err != nil {
			return nil, fmt.Errorf("read swiftlint's report: %w\n%s", err, out)
		}
		found := make([]baselines.Finding, 0, len(violations))
		for _, v := range violations {
			rel, err := filepath.Rel(dir, v.File) // SwiftLint names a file by its real path
			if err != nil {
				return nil, err
			}
			pos := filepath.ToSlash(rel) + ":" + strconv.Itoa(v.Line)
			found = append(found, baselines.Finding{Pos: pos, Message: v.Reason + " (" + v.Rule + ")"})
		}
		return found, nil
	}
	config := filepath.Join("..", "ios", ".swiftlint.yml")
	fixture.Lint(t, filepath.Join("testdata", "swiftlint"), driver.SlashWant, []string{config}, lint)
}
