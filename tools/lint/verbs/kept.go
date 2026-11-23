package verbs

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

// kept maps each name the owner keeps to the files it is kept in.
type kept map[string][]string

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

// holds matches path by its end, as the analyzer sees a file by its absolute path and kept.txt names it from the
// repository's root.
func (k kept) holds(name, path string) bool {
	path = filepath.ToSlash(path)
	return slices.ContainsFunc(k[name], func(file string) bool {
		return path == file || strings.HasSuffix(path, "/"+file)
	})
}
