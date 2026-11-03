package tools_test

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
)

var kotlinWant = regexp.MustCompile(`// want "([^"]*)"`)

// The Kotlin rules of android/lint, detekt's and Konsist's, find each marked line of their src/test/fixtures and
// nothing else. Each set's RulesTest, which check:android runs, holds what its rules find there to its
// src/test/findings.txt, one finding a line as file:line: message; this holds that list to the fixtures' marks.
func TestKotlinRulesFindTheMarks(t *testing.T) {
	t.Parallel()
	for _, set := range []string{"detekt", "konsist"} {
		t.Run(set, func(t *testing.T) {
			t.Parallel()
			dir := filepath.Join("..", "android", "lint", set, "src", "test")
			marks, err := driver.ReadMarks(filepath.Join(dir, "fixtures"), ".kt", kotlinWant)
			if err != nil {
				t.Fatal(err)
			}
			if len(marks) == 0 {
				t.Fatal("the fixtures mark no finding")
			}
			listed, err := os.ReadFile(filepath.Join(dir, "findings.txt"))
			if err != nil {
				t.Fatal(err)
			}
			var found []baselines.Finding
			for line := range strings.Lines(string(listed)) {
				pos, message, ok := strings.Cut(strings.TrimSuffix(line, "\n"), ": ")
				if !ok {
					t.Fatalf("findings.txt: %q is not file:line: message", line)
				}
				found = append(found, baselines.Finding{Pos: pos, Message: message})
			}
			for _, problem := range marks.Compare(found) {
				t.Error(problem)
			}
		})
	}
}
