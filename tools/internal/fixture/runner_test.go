package fixture_test

import (
	"maps"
	"slices"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// ReadFiles returns what Write wrote, folders included.
func TestReadFilesReturnsWhatWriteWrote(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	files := map[string]string{"a.txt": "a", "deep/er/b.txt": "b"}
	fixture.Write(t, root, files)
	if got := fixture.ReadFiles(t, root); !maps.Equal(got, files) {
		t.Errorf("ReadFiles = %q; want %q", got, files)
	}
}

// The runner runs nothing, and keeps each command's folder, name and arguments, and the files the folder held then.
// A command given no folder, which would run in the working directory, is kept with no files.
func TestTheRunnerKeepsWhatItWasGiven(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{"server/fly.toml": "app\n"})
	var ran []fixture.RunnerCall
	run := fixture.FakeRunner(t, &ran)
	if err := run(t.Context(), command.Spec{Dir: dir}, "fly", "deploy"); err != nil {
		t.Fatal(err)
	}
	if err := run(t.Context(), command.Spec{Dir: t.TempDir()}, "no-such-program-here"); err != nil {
		t.Fatal(err)
	}
	if err := run(t.Context(), command.Spec{}, "fly", "logs"); err != nil {
		t.Fatal(err)
	}
	if len(ran) != 3 || ran[0].Dir != dir || !slices.Equal(ran[0].Args, []string{"fly", "deploy"}) ||
		!maps.Equal(ran[0].Files, map[string]string{"server/fly.toml": "app\n"}) || len(ran[1].Files) != 0 ||
		ran[2].Dir != "" || !slices.Equal(ran[2].Args, []string{"fly", "logs"}) || ran[2].Files != nil {
		t.Errorf("ran %+v; want fly deploy in %s, holding server/fly.toml, a command in an empty folder, then fly logs "+
			"in no folder, with no files", ran, dir)
	}
}
