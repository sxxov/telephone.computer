package main

import (
	"slices"
	"strings"

	"telephone.computer/tools/internal/git"
)

func listChanges(root string) ([]string, error) {
	var files []string
	// Both names of a rename matter: an old preview can have images left behind.
	for _, args := range [][]string{
		{"diff", "--name-only", "-z", "--no-renames", "main...HEAD"},
		{"diff", "--name-only", "-z", "--no-renames", "HEAD"},
		{"ls-files", "-z", "--others", "--exclude-standard"},
	} {
		out, err := git.RunRaw(root, nil, args...)
		if err != nil {
			return nil, err
		}
		files = append(files, strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 })...)
	}
	slices.Sort(files)
	return slices.Compact(files), nil
}
