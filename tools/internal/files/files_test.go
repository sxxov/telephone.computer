package files_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/tools/internal/files"
)

func readFile(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// Write makes the folders a file goes in, and replaces a file that is there.
func TestWriteMakesFoldersAndReplaces(t *testing.T) {
	name := filepath.Join(t.TempDir(), "a", "b", "c.txt")
	for _, content := range []string{"first", "second"} {
		if err := files.Write(name, []byte(content)); err != nil {
			t.Fatal(err)
		}
		if got := readFile(t, name); got != content {
			t.Fatalf("after writing %q, the file holds %q", content, got)
		}
	}
}

func TestCopy(t *testing.T) {
	dir := t.TempDir()
	from, to := filepath.Join(dir, "from.txt"), filepath.Join(dir, "to", "to.txt")
	if err := files.Write(from, []byte("content")); err != nil {
		t.Fatal(err)
	}
	if err := files.Copy(from, to); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, to); got != "content" {
		t.Fatalf("the copy holds %q", got)
	}
}

// A file that is not there fails as one, so a caller can tell an optional file's absence from a failure.
func TestCopyOfNoFileIsNotExist(t *testing.T) {
	dir := t.TempDir()
	err := files.Copy(filepath.Join(dir, "none"), filepath.Join(dir, "to"))
	if !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("Copy of no file = %v, want os.ErrNotExist", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "to")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("Copy of no file made the target: %v", err)
	}
}
