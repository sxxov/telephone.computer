package main

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"
)

// compare reports, one line each, how the gen/ files in tree differ from the fresh output: a file missing or different
// in the tree, a file in have (the tree's gen/ files) that no generator writes any more, and fresh output outside a
// gen/ directory, which breaks the rule that generated code lives only there.
func compare(tree, fresh string, have []string) ([]string, error) {
	var drift []string
	wrote := map[string]bool{}
	err := filepath.WalkDir(fresh, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, err := filepath.Rel(fresh, p)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		wrote[rel] = true
		if !inGen(rel) {
			drift = append(drift, "outside gen/: "+rel)
			return nil
		}
		want, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		got, err := os.ReadFile(filepath.Join(tree, rel))
		switch {
		case errors.Is(err, fs.ErrNotExist):
			drift = append(drift, "missing: "+rel)
		case err != nil:
			return err
		case !bytes.Equal(got, want):
			drift = append(drift, "differs: "+rel)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	for _, rel := range have {
		if wrote[rel] {
			continue
		}
		// A tracked file already deleted from the tree is a correct deletion waiting for its commit.
		_, err := os.Stat(filepath.Join(tree, rel))
		switch {
		case err == nil:
			drift = append(drift, "stale: "+rel)
		case !errors.Is(err, fs.ErrNotExist):
			return nil, err
		}
	}
	sort.Strings(drift)
	return drift, nil
}

// inGen reports whether a slash-separated path lies under a directory named gen.
func inGen(rel string) bool {
	return slices.Contains(strings.Split(path.Dir(rel), "/"), "gen")
}
