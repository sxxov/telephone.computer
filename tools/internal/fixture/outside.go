package fixture

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// FindOutside returns the path inside the test's module of the repository's file at path, slash-separated from the
// repository's root: the same path under the module's testdata/repository, a symlink to the file. When that path does
// not reach the repository's file, it fails the test, naming the target the symlink needs, and returns the path all the
// same, so the test goes on to report what else it finds.
//
// go test reruns a cached test when a file it read changes only if that file's path is inside the module (cmd/go's
// computeTestInputsID skips the rest). So a test reads a file from outside the module by the path FindOutside returns,
// and calls FindOutside for a file that a command it runs reads, such as mise.toml for mise. A folder a test walks
// stays at its real path under FindRepositoryRoot, rechecked only by the gate's uncached run: filepath.WalkDir doesn't
// follow a symlinked root, so a walk from a linked folder would see the link alone. A test that loads packages through
// go/packages, which go list reads, is rerun uncached by tools/cmd/uncached; a folder of the module's that a test hands
// go list is named through PrepareListed.
func FindOutside(t testing.TB, path string) string {
	t.Helper()
	module, err := findNearest(".", "go.mod")
	repository, repositoryErr := findNearest(".", "go.work")
	if err = errors.Join(err, repositoryErr); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(module, "testdata", "repository", filepath.FromSlash(path))
	file := filepath.Join(repository, filepath.FromSlash(path))
	// The stat keys the test's cached result on the file the link reaches.
	_, err = os.Stat(link)
	reached, linkErr := filepath.EvalSymlinks(link)
	want, fileErr := filepath.EvalSymlinks(file)
	if err = errors.Join(err, linkErr, fileErr); err == nil && reached != want {
		err = fmt.Errorf("it reaches %s", reached)
	}
	if err != nil {
		target, relErr := filepath.Rel(filepath.Dir(link), file)
		t.Errorf("%s must be a symlink to the repository's %s, by the target %s: %v", link, path, target,
			errors.Join(relErr, err))
	}
	return link
}
