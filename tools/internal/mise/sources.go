package mise

import (
	"fmt"
	"path"
	"path/filepath"
	"strings"
)

// ResolveSources returns task's sources as globs from root, the repository's folder, slash-separated. A relative glob
// names files from the task's Dir, as mise reads it; a rendered template's absolute one, from where it points. A glob
// that starts with ! leaves out the files it matches. A glob that reaches outside root is an error.
func ResolveSources(task Task, root string) ([]string, error) {
	root = ResolvePath(root)
	dir := root
	if task.Dir != "" {
		dir = ResolvePath(task.Dir)
	}
	globs := make([]string, 0, len(task.Sources))
	for _, source := range task.Sources {
		glob, out := strings.CutPrefix(source, "!")
		if filepath.IsAbs(glob) {
			glob = ResolvePath(glob)
		} else {
			glob = filepath.Join(dir, glob)
		}
		rel, err := filepath.Rel(root, glob)
		if err != nil || !filepath.IsLocal(rel) {
			return nil, fmt.Errorf("task %s: source %q is outside %s", task.Name, source, root)
		}
		if out {
			rel = "!" + rel
		}
		globs = append(globs, filepath.ToSlash(rel))
	}
	return globs, nil
}

// MatchSources reports whether file, slash-separated from the folder globs are resolved from, is one globs name: a
// glob without ! matches it, and none with ! does.
func MatchSources(globs []string, file string) bool {
	matched := false
	for _, glob := range globs {
		if out, ok := strings.CutPrefix(glob, "!"); ok {
			if matchGlob(strings.Split(out, "/"), strings.Split(file, "/")) {
				return false
			}
		} else if !matched {
			matched = matchGlob(strings.Split(glob, "/"), strings.Split(file, "/"))
		}
	}
	return matched
}

// matchGlob reports whether a path's segments match a glob's, as mise matches a source: ** matches any number of
// segments, none included, and every other segment matches as path.Match does.
func matchGlob(glob, segments []string) bool {
	for len(glob) > 0 {
		if glob[0] == "**" {
			for skip := 0; skip <= len(segments); skip++ {
				if matchGlob(glob[1:], segments[skip:]) {
					return true
				}
			}
			return false
		}
		if len(segments) == 0 {
			return false
		}
		if ok, err := path.Match(glob[0], segments[0]); err != nil || !ok {
			return false
		}
		glob, segments = glob[1:], segments[1:]
	}
	return len(segments) == 0
}
