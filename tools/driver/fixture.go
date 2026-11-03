package driver

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
)

// FixtureEnv is the environment that loads a test's fixture module on its own: no workspace, no network and the local
// toolchain, with goflags as GOFLAGS (such as -mod=mod, so a fixture needs no go.sum).
func FixtureEnv(goflags ...string) []string {
	return []string{"GOWORK=off", "GOPROXY=off", "GOTOOLCHAIN=local", "GOFLAGS=" + strings.Join(goflags, " ")}
}

// Want marks the line of a lint fixture that expects a finding: // want "pattern", the pattern a regular expression
// that the finding's message matches.
var Want = regexp.MustCompile(`// want "([^"]*)"`)

// LintFixture holds a linter's rules to the fixture folder's Want marks, in any of its files. It copies the folder to a
// new one, by its real path since a linter may name files by theirs, with each of configs at the root under its own
// name, where a linter finds its configuration. lint runs the linter there and returns its findings, files relative to
// that folder. t fails on each finding no mark expects, and on each mark no finding meets.
func LintFixture(t testing.TB, fixture string, configs []string, lint func(dir string) ([]baselines.Finding, error)) {
	t.Helper()
	marks, err := ReadMarks(fixture, "", Want)
	if err != nil {
		t.Fatal(err)
	}
	if len(marks) == 0 {
		t.Fatalf("%s marks no finding", fixture)
	}
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.CopyFS(dir, os.DirFS(fixture)); err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		data, err := os.ReadFile(config)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, filepath.Base(config)), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	found, err := lint(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range marks.Compare(found) {
		t.Error(problem)
	}
}
