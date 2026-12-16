package mise_test

import (
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/tools/internal/mise"
)

// ResolveSources names each source from the repository's folder: a relative one from the task's folder, a rendered
// template's absolute one from where it points, a ! one still leaving out what it matches.
func TestResolveSourcesNamesEachFromTheRoot(t *testing.T) {
	root := t.TempDir()
	task := mise.Task{Name: "listed", Dir: filepath.Join(root, "sub"),
		Sources: []string{"x/**/*", "!x/skip", filepath.Join(root, "top.txt")}}
	globs, err := mise.ResolveSources(task, root)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"sub/x/**/*", "!sub/x/skip", "top.txt"}; !slices.Equal(globs, want) {
		t.Errorf("ResolveSources = %q; want %q", globs, want)
	}
}

// A source that reaches outside the repository is an error, never a glob that matches nothing there.
func TestResolveSourcesRefusesOutsideTheRoot(t *testing.T) {
	root := t.TempDir()
	task := mise.Task{Name: "far", Dir: root, Sources: []string{"../elsewhere/**/*"}}
	if globs, err := mise.ResolveSources(task, root); err == nil {
		t.Errorf("ResolveSources = %q; want an error for a source outside the root", globs)
	}
}

func TestMatchSources(t *testing.T) {
	globs := []string{"**/*", "!plan/**/*", "ios/Packages/*/Package.swift", "*/go.mod"}
	for file, want := range map[string]bool{
		"mise.toml":                          true,
		"core/store/store.go":                true,
		"plan/tickets/V2-1.md":               false,
		"planner/a.go":                       true,
		"ios/Packages/Media/Package.swift":   true,
		"ios/Packages/Media/Sources/a.swift": true,
	} {
		if got := mise.MatchSources(globs, file); got != want {
			t.Errorf("MatchSources(%q) = %v; want %v", file, got, want)
		}
	}
	narrow := []string{"ios/Packages/*/Package.swift", "*/go.mod", "core/**/*"}
	for file, want := range map[string]bool{
		"ios/Packages/Media/Package.swift":   true,
		"ios/Packages/Media/Sources/a.swift": false,
		"core/go.mod":                        true,
		"core/a/b/c.go":                      true,
		"server/x/go.mod":                    false,
		"go.mod":                             false,
	} {
		if got := mise.MatchSources(narrow, file); got != want {
			t.Errorf("MatchSources(narrow, %q) = %v; want %v", file, got, want)
		}
	}
}
