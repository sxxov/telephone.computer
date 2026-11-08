package fixture

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// Outside returns the path inside the test's module of the repository's file at path, slash-separated from the
// repository's root: the same path under the module's testdata/repository, a symlink to the file. It fails the test
// when that path does not reach the repository's file.
//
// go test reruns a cached test when a file it read changes only if that file's path is inside the module (cmd/go's
// computeTestInputsID skips the rest). So a test reads a file from outside the module by the path Outside returns, and
// calls Outside for a file that a command it runs reads, such as mise.toml for mise. A folder a test walks stays at its
// real path under RepositoryRoot, rechecked only by the gate's uncached run: filepath.WalkDir doesn't follow a
// symlinked root, so a walk from a linked folder would see the link alone.
func Outside(t testing.TB, path string) string {
	t.Helper()
	module, err := nearest(".", "go.mod")
	repository, repositoryErr := nearest(".", "go.work")
	if err = errors.Join(err, repositoryErr); err == nil {
		path, err = outside(module, repository, path)
	}
	if err != nil {
		t.Fatal(err)
	}
	return path
}

// RepositoryRoot returns the repository's root, the folder that holds go.work, as a path from the test's folder: where
// a test that walks the repository starts. A file of it the test reads goes through Outside.
func RepositoryRoot(t testing.TB) string {
	t.Helper()
	root, err := nearest(".", "go.work")
	if err != nil {
		t.Fatal(err)
	}
	return root
}

// outside is Outside for the module in the folder module, of the repository in the folder repository.
func outside(module, repository, path string) (string, error) {
	link := filepath.Join(module, "testdata", "repository", filepath.FromSlash(path))
	file := filepath.Join(repository, filepath.FromSlash(path))
	// The stat keys the test's cached result on the file the link reaches.
	_, err := os.Stat(link)
	reached, linkErr := filepath.EvalSymlinks(link)
	want, fileErr := filepath.EvalSymlinks(file)
	err = errors.Join(err, linkErr, fileErr)
	if err == nil && reached == want {
		return link, nil
	}
	if err == nil {
		err = fmt.Errorf("it reaches %s", reached)
	}
	target, relErr := filepath.Rel(filepath.Dir(link), file)
	if relErr != nil {
		return "", relErr
	}
	return "", fmt.Errorf("%s must be a symlink to the repository's %s, by the target %s: %w", link, path, target, err)
}

// nearest is the nearest folder at or above the folder dir that holds a file named marker: go.mod for the module dir is
// in, go.work for its repository. It is written from dir, as dir is: ".." from a package's folder, say.
func nearest(dir, marker string) (string, error) {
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

// within reports whether path lies in the folder dir as both are written, a symlink unresolved.
func within(dir, path string) bool {
	from, dirErr := filepath.Abs(dir)
	to, pathErr := filepath.Abs(path)
	rel, err := filepath.Rel(from, to)
	return dirErr == nil && pathErr == nil && err == nil && filepath.IsLocal(rel)
}
