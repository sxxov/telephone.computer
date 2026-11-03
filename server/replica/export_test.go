package replica

import "path/filepath"

// Margin is how much earlier than the last pass's start a change still counts as new.
const Margin = margin

// Markers are the paths of the passes' markers in the data directory dir.
func Markers(dir string) []string {
	paths := make([]string, len(sets))
	for i, s := range sets {
		paths[i] = filepath.Join(dir, s.marker)
	}
	return paths
}
