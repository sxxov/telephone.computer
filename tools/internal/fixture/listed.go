package fixture

import (
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/mod/modfile"
)

// PrepareListed returns dir, a folder the test has go list read, after opening each folder at or under it, and under
// each folder that a go.mod or go.work there points go list to, so that go test reruns the test when a file there is
// edited, added or removed.
//
// go test reruns a cached test only when a file or folder that the test's own process opened or stat'ed inside its
// module has changed (cmd/go's computeTestInputsID), and an opened folder keys the result on each entry's name, size
// and modification time. go list reads in a process of its own: a test that hands it dir alone, as analysistest.Run,
// driver.Run and workspace.ListPackages do, would pass from its cache after an edit only go list reads, such as an
// import in a fixture, or a file added to a package it loads. So a test names each folder it hands them through
// PrepareListed, as tools/analyzers/listed holds it to. go list reads past dir too, where a go.mod's replace or a
// go.work's use or replace names a folder: PrepareListed follows each such folder in the test's module, as it follows
// dir. It leaves out one that holds the test's own folder, such as a go.work's use of the module itself, which would
// walk the whole module. A t.TempDir folder, outside the module, is no input go test keys on, so it needs no
// PrepareListed.
func PrepareListed(t testing.TB, dir string) string {
	t.Helper()
	module, err := findNearest(".", "go.mod")
	if err != nil {
		t.Fatal(err)
	}
	walked := map[string]bool{}
	var walk func(root string) error
	walk = func(root string) error {
		return filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			abs, err := filepath.Abs(path)
			if err != nil {
				return err
			}
			if entry.IsDir() {
				if walked[abs] {
					return filepath.SkipDir
				}
				walked[abs] = true
				return nil
			}
			for _, target := range findPointed(path) {
				if abs, err := filepath.Abs(target); err == nil && !walked[abs] && isWithin(module, target) &&
					!isWithin(target, ".") {
					if err := walk(target); err != nil {
						return err
					}
				}
			}
			return nil
		})
	}
	if err := walk(dir); err != nil {
		t.Fatal(err)
	}
	return dir
}

// findPointed returns the folders that the file at path, if it is a go.mod or a go.work, points go list to: each
// replace by a folder, and a go.work's uses, as paths from the test's folder. A file that does not parse points
// nowhere: go list fails on it, so reads nothing past it.
func findPointed(path string) []string {
	name := filepath.Base(path)
	if name != "go.mod" && name != "go.work" {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var folders []string
	var replaces []*modfile.Replace
	if name == "go.mod" {
		file, err := modfile.Parse(path, data, nil)
		if err != nil {
			return nil
		}
		replaces = file.Replace
	} else {
		file, err := modfile.ParseWork(path, data, nil)
		if err != nil {
			return nil
		}
		for _, use := range file.Use {
			folders = append(folders, use.Path)
		}
		replaces = file.Replace
	}
	for _, replace := range replaces {
		if modfile.IsDirectoryPath(replace.New.Path) {
			folders = append(folders, replace.New.Path)
		}
	}
	for i, folder := range folders {
		if !filepath.IsAbs(folder) {
			folders[i] = filepath.Join(filepath.Dir(path), filepath.FromSlash(folder))
		}
	}
	return folders
}
