package kotlin_test

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
)

// The Kotlin rules of android/lint find each marked line of their src/test/fixtures and nothing else. Each rule set's
// RulesTest, which check:android runs, holds what its rules find there to its src/test/findings.txt, one finding a line
// as file:line: Rule: message; this holds that list to the fixtures' marks.
func TestKotlinRulesFindTheMarks(t *testing.T) {
	t.Parallel()
	lint := filepath.Join(fixture.FindRepositoryRoot(t), "android", "lint")
	sets, err := listRuleSets(lint)
	if err != nil {
		t.Fatal(err)
	}
	for _, set := range sets {
		t.Run(set, func(t *testing.T) {
			t.Parallel()
			dir := filepath.Join(lint, set, "src", "test")
			// The list is what the rules found over these fixtures, so it is read from the repository
			// (fixture.FindOutside), not from the copy. The fixtures, a folder Lint walks, stay where they are.
			list := fixture.FindOutside(t, "android/lint/"+set+"/src/test/findings.txt")
			read := func(string) ([]baselines.Finding, error) {
				listed, err := os.ReadFile(list)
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
			fixture.Lint(t, filepath.Join(dir, "fixtures"), driver.SlashMark, nil, read)
		})
	}
}

// listRuleSets returns the rule sets under lint: each folder whose src/test/findings.txt lists what its rules find over
// its src/test/fixtures. A folder with fixtures and no list would skip the check, so it is an error, as is no set at
// all.
func listRuleSets(lint string) ([]string, error) {
	set := func(path string) string { return filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(path)))) }
	lists, err := filepath.Glob(filepath.Join(lint, "*", "src", "test", "findings.txt"))
	if err != nil {
		return nil, err
	}
	fixtures, err := filepath.Glob(filepath.Join(lint, "*", "src", "test", "fixtures"))
	if err != nil {
		return nil, err
	}
	var sets []string
	for _, list := range lists {
		sets = append(sets, set(list))
	}
	if len(sets) == 0 {
		return nil, fmt.Errorf("%s holds no rule set with a src/test/findings.txt", lint)
	}
	var unlisted []error
	for _, dir := range fixtures {
		if !slices.Contains(sets, set(dir)) {
			unlisted = append(unlisted, fmt.Errorf("%s has src/test/fixtures but no src/test/findings.txt: its "+
				"RulesTest lists there what its rules find, through lint/findings", filepath.Join(lint, set(dir))))
		}
	}
	return sets, errors.Join(unlisted...)
}

// A rule set with fixtures and a list is read, and a folder with neither, such as lint/findings, is no set. A set with
// fixtures and no list fails, by name, as does a lint folder with no set.
func TestRuleSets(t *testing.T) {
	t.Parallel()
	lint := t.TempDir()
	if _, err := listRuleSets(lint); err == nil || !strings.Contains(err.Error(), "holds no rule set") {
		t.Fatalf("no set: %v", err)
	}
	fixture.Write(t, lint, map[string]string{
		"listed/src/test/fixtures/feature/sample/Sample.kt": "package computer.telephone.feature.sample\n",
		"listed/src/test/findings.txt":                      "",
		"findings/src/main/kotlin/Findings.kt":              "package computer.telephone.lint.findings\n",
	})
	if sets, err := listRuleSets(lint); err != nil || !slices.Equal(sets, []string{"listed"}) {
		t.Fatalf("a listed set: sets %q, error %v", sets, err)
	}
	fixture.Write(t, lint, map[string]string{
		"unlisted/src/test/fixtures/feature/sample/Sample.kt": "package computer.telephone.feature.sample\n",
	})
	want := filepath.Join(lint, "unlisted") + " has src/test/fixtures but no src/test/findings.txt"
	if _, err := listRuleSets(lint); err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("a set without its list: %v, want %q", err, want)
	}
}
