package git_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
)

// Files lists tracked files and untracked ones git does not ignore, in order and within the pathspecs; Tracked lists
// the tracked ones alone. A tracked file deleted from the work tree is still listed.
func TestFilesAndTracked(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("tracked", map[string]string{
		".gitignore": "build/\n", "ios/b.swift": "", "ios/a.swift": "", "ios/gone.swift": "", "readme.md": "",
	})
	fixture.Write(t, repo.Dir, map[string]string{
		"ios/new.swift": "", "ios/build/out.swift": "", "ios/testdata/stub.swift": "", "ios/deep/testdata/x/y.swift": "",
	})
	if err := os.Remove(filepath.Join(repo.Dir, "ios", "gone.swift")); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name      string
		list      func(string, ...string) ([]string, error)
		pathspecs []string
		want      []string
	}{
		{"files", git.Files, []string{"ios", git.NoTestdata},
			[]string{"ios/a.swift", "ios/b.swift", "ios/gone.swift", "ios/new.swift"}},
		{"files, every one", git.Files, nil, []string{".gitignore", "ios/a.swift", "ios/b.swift",
			"ios/deep/testdata/x/y.swift", "ios/gone.swift", "ios/new.swift", "ios/testdata/stub.swift", "readme.md"}},
		{"files, excluding", git.Files, []string{"ios", ":(exclude)ios/b.swift", git.NoTestdata},
			[]string{"ios/a.swift", "ios/gone.swift", "ios/new.swift"}},
		{"tracked", git.Tracked, []string{"*.swift"}, []string{"ios/a.swift", "ios/b.swift", "ios/gone.swift"}},
		{"none", git.Files, []string{"android"}, nil},
	} {
		got, err := tc.list(repo.Dir, tc.pathspecs...)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, tc.want) {
			t.Errorf("%s: %q; want %q", tc.name, got, tc.want)
		}
	}
}

func TestOutputCarriesGitsMessage(t *testing.T) {
	t.Parallel()
	_, err := git.Output(t.TempDir(), "rev-parse", "HEAD")
	if err == nil || !strings.Contains(err.Error(), "git rev-parse HEAD") || !strings.Contains(err.Error(), "not a git repository") {
		t.Fatalf("err = %v; want git's own message", err)
	}
}
