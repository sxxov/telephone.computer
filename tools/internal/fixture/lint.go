package fixture

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
)

// Lint holds a linter's rules to the marks in the files of the folder dir, as driver.ReadMarks reads mark (such as
// driver.SlashWant). It copies dir to a new folder, by its real path since a linter may name files by theirs, with each
// of configs at the root under its own name, where a linter finds its configuration. lint runs the linter there and
// returns its findings, files relative to that folder. t fails on each finding no mark expects, and on each mark no
// finding meets.
//
// Name a config by a path inside the test's module, through a symlink in its testdata/ when the file lives elsewhere
// (tools/testdata/.golangci.yml). go test reruns a cached test when a file it read changes only if that file's path is
// inside the module, so a config read from above the module would leave the test cached after a change.
func Lint(t testing.TB, dir string, mark *regexp.Regexp, configs []string,
	lint func(dir string) ([]baselines.Finding, error)) {
	t.Helper()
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
