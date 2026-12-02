package fixture_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/harness/killer"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// PrepareListed opens each folder at or under its own, and under each folder its go.mod and go.work point go list to,
// as the log that go test keys a cached result on records it: so an entry edited, added or removed in any of them
// reruns the test. main's go.mod replaces a module with dep, whose own replaces one with next; its go.work uses used
// and replaces one with replaced. It leaves out the folder nothing names, a replace by version, the test's own folder
// (fixture, which holds it) and the repository's root (outside the module). The test runs its own binary with that log,
// the test.testlogfile flag go test passes, and reads what the binary opened.
func TestListedOpensEveryFolderGoListReads(t *testing.T) {
	dir := filepath.Join("testdata", "listed", "main")
	if _, ok := killer.ParseChild(t.Name()); ok {
		if got := fixture.PrepareListed(t, dir); got != dir {
			t.Errorf("Listed returned %s; want %s", got, dir)
		}
		return
	}
	t.Parallel()
	log := filepath.Join(t.TempDir(), "log")
	args := append([]string{"-test.testlogfile=" + log}, killer.BuildChildArgs(t.Name())...)
	if _, err := command.CaptureOutput(t.Context(), command.Spec{}, os.Args[0], args...); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	var opened []string
	for line := range strings.Lines(string(data)) {
		if name, ok := strings.CutPrefix(strings.TrimSuffix(line, "\n"), "open "); ok {
			opened = append(opened, filepath.ToSlash(filepath.Clean(name)))
		}
	}
	slices.Sort(opened)
	opened = slices.Compact(opened)
	want := []string{
		"testdata/listed/dep", "testdata/listed/dep/go.mod", "testdata/listed/dep/pkg",
		"testdata/listed/main", "testdata/listed/main/go.mod", "testdata/listed/main/go.work", "testdata/listed/main/sub",
		"testdata/listed/next", "testdata/listed/replaced", "testdata/listed/used", "testdata/listed/used/go.mod",
	}
	if !slices.Equal(opened, want) {
		t.Errorf("Listed opened\n%s\nwant\n%s", strings.Join(opened, "\n"), strings.Join(want, "\n"))
	}
}
