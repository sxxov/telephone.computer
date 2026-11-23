package verbs

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

// kept is tools/lint/kept.txt: each name the owner keeps, with the files it is kept in.
type kept map[string][]string

// parseKept reads kept names: `<name> <file>` a line, the file slash-separated from the repository's root, # starting
// a comment.
func parseKept(text string) (kept, error) {
	k := kept{}
	for i, line := range strings.Split(text, "\n") {
		content, _, _ := strings.Cut(line, "#")
		fields := strings.Fields(content)
		switch len(fields) {
		case 0:
		case 2:
			k[fields[0]] = append(k[fields[0]], fields[1])
		default:
			return nil, fmt.Errorf("kept.txt:%d: want `<name> <file>`, got %q", i+1, strings.TrimSpace(line))
		}
	}
	return k, nil
}

// holds reports whether name is kept in the file at path, which may be absolute.
func (k kept) holds(name, path string) bool {
	path = filepath.ToSlash(path)
	return slices.ContainsFunc(k[name], func(file string) bool {
		return path == file || strings.HasSuffix(path, "/"+file)
	})
}
