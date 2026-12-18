package main

import (
	"slices"
	"strings"

	"telephone.computer/tools/internal/git"
	previews "telephone.computer/tools/lint/catalogue"
)

func listChanges(root string) ([]string, string, error) {
	var files []string
	// Both names of a rename matter: an old preview can have images left behind.
	for _, args := range [][]string{
		{"diff", "--name-only", "-z", "--no-renames", "main...HEAD"},
		{"diff", "--name-only", "-z", "--no-renames", "HEAD"},
		{"ls-files", "-z", "--others", "--exclude-standard"},
	} {
		out, err := git.RunRaw(root, nil, args...)
		if err != nil {
			return nil, "", err
		}
		files = append(files, strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 })...)
	}
	slices.Sort(files)
	files = slices.Compact(files)
	var mainScreenList []byte
	if slices.Contains(files, previews.ScreenListFile) {
		// An unavailable baseline leaves the screen list unmapped.
		mainScreenList, _ = git.RunRaw(root, nil, "show", "main:"+previews.ScreenListFile)
	}
	return files, string(mainScreenList), nil
}
