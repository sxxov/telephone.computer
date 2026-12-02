// Package fixture writes the file trees, git repositories and schema files that tests build their fixtures from.
package fixture

import (
	"path/filepath"
	"testing"

	"fmt"
	"os"

	"io/fs"

	"telephone.computer/tools/internal/files"
)

// Write writes contents, slash-separated paths relative to root mapped to their contents, under root, as files.Write
// does: making folders as needed, and replacing a file that exists. It fails the test on any error.
func Write(t testing.TB, root string, contents map[string]string) {
	t.Helper()
	for name, content := range contents {
		if err := files.Write(filepath.Join(root, filepath.FromSlash(name)), []byte(content)); err != nil {
			t.Fatal(err)
		}
	}
}

// FindRepositoryRoot returns the repository's root, the folder that holds go.work, as a path from the test's folder: where
// a test that walks the repository starts. A file of it the test reads goes through FindOutside.
func FindRepositoryRoot(t testing.TB) string {
	t.Helper()
	root, err := findNearest(".", "go.work")
	if err != nil {
		t.Fatal(err)
	}
	return root
}

// findNearest returns the nearest folder at or above the folder dir that holds a file named marker: go.mod for the module dir is
// in, go.work for its repository. It is written from dir, as dir is: ".." from a package's folder, say.
func findNearest(dir, marker string) (string, error) {
	for {
		if _, err := os.Stat(filepath.Join(dir, marker)); err == nil {
			return dir, nil
		}
		abs, err := filepath.Abs(dir)
		if err != nil {
			return "", err
		}
		if filepath.Dir(abs) == abs {
			return "", fmt.Errorf("no %s at or above the test's folder", marker)
		}
		dir = filepath.Join(dir, "..")
	}
}

// isWithin reports whether path lies in the folder dir as both are written, a symlink unresolved.
func isWithin(dir, path string) bool {
	from, dirErr := filepath.Abs(dir)
	to, pathErr := filepath.Abs(path)
	rel, err := filepath.Rel(from, to)
	return dirErr == nil && pathErr == nil && err == nil && filepath.IsLocal(rel)
}

// ReadFiles returns the files under root, slash-separated paths relative to root mapped to their contents, as Write takes
// them. It fails the test on any error.
func ReadFiles(t testing.TB, root string) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, path)
		files[filepath.ToSlash(rel)] = string(data)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}
