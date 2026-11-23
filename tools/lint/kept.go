package lint

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

// Kept maps each name the owner keeps to the files it is kept in.
type Kept map[string][]string

func ParseKept(text string) (Kept, error) {
	k := Kept{}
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

// Holds matches path by its end, as an analyzer sees a file by its absolute path and kept.txt names it from the
// repository's root.
func (k Kept) Holds(name, path string) bool {
	path = filepath.ToSlash(path)
	return slices.ContainsFunc(k[name], func(file string) bool {
		return path == file || strings.HasSuffix(path, "/"+file)
	})
}
