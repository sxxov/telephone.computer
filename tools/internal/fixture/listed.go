package fixture

import (
	"io/fs"
	"path/filepath"
	"testing"
)

// Listed returns dir, a folder the test has go list read, after opening each folder at or under it, so that go test
// reruns the test when a file there is edited, added or removed.
//
// go test reruns a cached test only when a file or folder that the test's own process opened or stat'ed inside its
// module has changed (cmd/go's computeTestInputsID), and an opened folder keys the result on each entry's name, size
// and modification time. go list reads in a process of its own: a test that hands it dir alone, as analysistest.Run,
// driver.Run and workspace.List do, would pass from its cache after an edit only go list reads, such as an import in a
// fixture, or a file added to a package it loads. So a test names each folder it hands them through Listed, as
// tools/analyzers/listed holds it to. A folder outside the module, such as t.TempDir's, is no input go test keys on:
// Listed costs it a walk, and gains it nothing.
func Listed(t testing.TB, dir string) string {
	t.Helper()
	if err := filepath.WalkDir(dir, func(_ string, _ fs.DirEntry, err error) error { return err }); err != nil {
		t.Fatal(err)
	}
	return dir
}
