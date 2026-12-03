package fixture

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
)

// Lint holds a linter's rules to the marks in the files of the folder dir, as driver.ReadMarks reads mark (such as
// driver.SlashMark). It copies dir to a new folder, by its real path since a linter may name files by theirs, with each
// of configs at the root under its own name, where a linter finds its configuration. lint runs the linter there and
// returns its findings, files relative to that folder. t fails on each finding no mark expects, and on each mark no
// finding meets.
//
// A config whose path, as written, lies outside the test's module fails the test before the linter runs: name a config
// from elsewhere by FindOutside, so that go test reruns the test when the config changes.
func Lint(t testing.TB, dir string, mark *regexp.Regexp, configs []string,
	lint func(dir string) ([]baselines.Finding, error)) {
	t.Helper()
	module, err := findNearest(".", "go.mod")
	if err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		if !isWithin(module, config) {
			t.Errorf("%s is outside the test's module, so go test would not rerun the test when it changed: name it by "+
				"fixture.FindOutside", config)
			return
		}
	}
	marks, err := driver.ReadMarks(dir, "", mark)
	if err != nil {
		t.Fatal(err)
	}
	if len(marks) == 0 {
		t.Fatalf("%s marks no finding", dir)
	}
	copied, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.CopyFS(copied, os.DirFS(dir)); err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		data, err := os.ReadFile(config)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(copied, filepath.Base(config)), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	found, err := lint(copied)
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range marks.Compare(found) {
		t.Error(problem)
	}
}
