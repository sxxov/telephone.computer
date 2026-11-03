package tools_test

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
)

// The Kotlin rules of android/lint, detekt's and Konsist's, find each marked line of their src/test/fixtures and
// nothing else. Each set's RulesTest, which check:android runs, holds what its rules find there to its
// src/test/findings.txt, one finding a line as file:line: message; this holds that list to the fixtures' marks.
func TestKotlinRulesFindTheMarks(t *testing.T) {
	t.Parallel()
	for _, set := range []string{"detekt", "konsist"} {
		t.Run(set, func(t *testing.T) {
			t.Parallel()
			dir := filepath.Join("..", "android", "lint", set, "src", "test")
			// The list is what the rules found over these fixtures, so it is read where it is, not in the copy.
			read := func(string) ([]baselines.Finding, error) {
				listed, err := os.ReadFile(filepath.Join(dir, "findings.txt"))
				if err != nil {
					return nil, err
				}
				var found []baselines.Finding
				for line := range strings.Lines(string(listed)) {
					pos, message, ok := strings.Cut(strings.TrimSuffix(line, "\n"), ": ")
					if !ok {
						return nil, fmt.Errorf("findings.txt: %q is not file:line: message", line)
					}
					found = append(found, baselines.Finding{Pos: pos, Message: message})
				}
				return found, nil
			}
			fixture.Lint(t, filepath.Join(dir, "fixtures"), driver.SlashWant, nil, read)
		})
	}
}
