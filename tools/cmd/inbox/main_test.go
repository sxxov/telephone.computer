package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"telephone.computer/core/store"
	"telephone.computer/tools/internal/fixture"
)

// The tool makes only a new file: it leaves one that is there, which may be an app's own core.sqlite, as it was.
func TestAFileThatIsThereIsLeftAsItWas(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{"core.sqlite": "an app's own"})
	path := filepath.Join(dir, "core.sqlite")

	if err := writeFile(t.Context(), path, time.Now()); err == nil {
		t.Error("writeFile over a file that is there returned no error")
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "an app's own" {
		t.Errorf("the file holds %q (%v), want it as it was", data, err)
	}
}

// A new file at a path whose folder is missing is made with its folder, and holds the inbox once closed.
func TestANewFileHoldsTheInbox(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "Application Support", "core", "core.sqlite")
	if err := writeFile(t.Context(), path, time.Now()); err != nil {
		t.Fatal(err)
	}

	s, err := store.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if rows := readInbox(t, s); len(rows) != len(chats) {
		t.Errorf("the file's inbox lists %d chats, want %d", len(rows), len(chats))
	}
}

// A path relative to the working directory names a file there, as a shell's does.
func TestARelativePathIsMadeInTheWorkingDirectory(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	if err := writeFile(t.Context(), filepath.Join(".build", "inbox", "core.sqlite"), time.Now()); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(filepath.Join(dir, ".build", "inbox", "core.sqlite")); err != nil {
		t.Errorf("no core.sqlite under the working directory: %v", err)
	}
}
