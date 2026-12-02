package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/git"
)

// baselineFolder is the folder of shrink-only baselines.
const baselineFolder = "tools/baselines"

// ShrinkOnly returns the gate's check that no baseline in the tree grew against the commit the tree was built on
// (where it forks from base): an entry may shrink or go, and none arrives, not even with a new rule.
func ShrinkOnly(base string) func(tree string) error {
	return func(tree string) error {
		fork, err := git.RunOutput(tree, "merge-base", "HEAD", base)
		if err != nil {
			return err
		}
		paths, err := filepath.Glob(filepath.Join(tree, baselineFolder, "*.txt"))
		if err != nil {
			return err
		}
		var grown []string
		for _, path := range paths {
			rel := baselineFolder + "/" + filepath.Base(path)
			prev, next, err := readVersions(tree, fork, rel)
			if err != nil {
				return err
			}
			for _, entry := range baselines.FindGrown(prev, next) {
				grown = append(grown, rel+": "+entry.String())
			}
		}
		if len(grown) > 0 {
			return fmt.Errorf("baselines only shrink, but these grew since %s:\n%s", git.FormatCommitLabel(fork), strings.Join(grown, "\n"))
		}
		return nil
	}
}

// readVersions parses the baseline at rel as the commit fork had it (empty if it had none) and as the tree has it.
func readVersions(tree, fork, rel string) (prev, next baselines.File, err error) {
	data, err := os.ReadFile(filepath.Join(tree, filepath.FromSlash(rel)))
	if err != nil {
		return prev, next, err
	}
	if next, err = baselines.Parse(strings.NewReader(string(data))); err != nil {
		return prev, next, fmt.Errorf("%s: %w", rel, err)
	}
	if listed, err := git.RunOutput(tree, "ls-tree", "--name-only", fork, "--", rel); err != nil || listed == "" {
		return prev, next, err // fork had no such baseline: it is new, and every entry arrives with its rule
	}
	before, err := git.RunOutput(tree, "show", fork+":"+rel)
	if err != nil {
		return prev, next, err
	}
	if prev, err = baselines.Parse(strings.NewReader(before)); err != nil {
		return prev, next, fmt.Errorf("%s at %s: %w", rel, git.FormatCommitLabel(fork), err)
	}
	return prev, next, nil
}
