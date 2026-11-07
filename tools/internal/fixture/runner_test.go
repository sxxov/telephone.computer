package fixture_test

import (
	"maps"
	"slices"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// Read returns what Write wrote, folders included.
func TestReadReturnsWhatWriteWrote(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	files := map[string]string{"a.txt": "a", "deep/er/b.txt": "b"}
	fixture.Write(t, root, files)
	if got := fixture.Read(t, root); !maps.Equal(got, files) {
		t.Errorf("Read = %q; want %q", got, files)
	}
}

// The runner runs nothing, and keeps each command's folder, name and arguments, and the files the folder held then.
func TestTheRunnerKeepsWhatItWasGiven(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{"server/fly.toml": "app\n"})
	var ran []fixture.Ran
	run := fixture.Runner(t, &ran)
	if err := run(t.Context(), command.Spec{Dir: dir}, "fly", "deploy"); err != nil {
		t.Fatal(err)
	}
	if err := run(t.Context(), command.Spec{Dir: t.TempDir()}, "no-such-program-here"); err != nil {
		t.Fatal(err)
	}
	if len(ran) != 2 || ran[0].Dir != dir || !slices.Equal(ran[0].Args, []string{"fly", "deploy"}) ||
		!maps.Equal(ran[0].Files, map[string]string{"server/fly.toml": "app\n"}) || len(ran[1].Files) != 0 {
		t.Errorf("ran %+v; want fly deploy in %s, holding server/fly.toml, then a command in an empty folder", ran, dir)
	}
}
