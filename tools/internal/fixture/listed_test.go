package fixture_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// listedChild is set in the environment of the test binary that TestListedOpensEveryFolder runs, which calls Listed.
const listedChild = "FIXTURE_LISTED_CHILD"

// Listed opens each folder at or under its own, as the log that go test keys a cached result on records it: so an
// entry edited, added or removed in any of them reruns the test. The test runs its own binary with that log, the
// test.testlogfile flag go test passes, and reads the folders the binary opened.
func TestListedOpensEveryFolder(t *testing.T) {
	dir := filepath.Join("testdata", "lint")
	if os.Getenv(listedChild) != "" {
		if got := fixture.Listed(t, dir); got != dir {
			t.Errorf("Listed returned %s; want %s", got, dir)
		}
		return
	}
	t.Parallel()
	log := filepath.Join(t.TempDir(), "log")
	if _, err := command.Output(t.Context(), command.Spec{Env: []string{listedChild + "=1"}}, os.Args[0],
		"-test.run=^TestListedOpensEveryFolder$", "-test.testlogfile="+log); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	var opened []string
	for line := range strings.Lines(string(data)) {
		if name, ok := strings.CutPrefix(strings.TrimSuffix(line, "\n"), "open "); ok {
			opened = append(opened, filepath.Clean(name))
		}
	}
	for _, folder := range []string{dir, filepath.Join(dir, "sub")} {
		if !slices.Contains(opened, folder) {
			t.Errorf("Listed left %s unopened; it opened %q", folder, opened)
		}
	}
}
