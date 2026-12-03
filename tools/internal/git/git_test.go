package git_test

import (
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
)

// ListFiles lists tracked files and untracked ones git does not ignore, in order and within the pathspecs; ListTracked
// lists the tracked ones alone. Neither lists a tracked file deleted from the work tree, whose deletion is not staged.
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
		{"files", git.ListFiles, []string{"ios", git.NoTestdata},
			[]string{"ios/a.swift", "ios/b.swift", "ios/new.swift"}},
		{"files, every one", git.ListFiles, nil, []string{".gitignore", "ios/a.swift", "ios/b.swift",
			"ios/deep/testdata/x/y.swift", "ios/new.swift", "ios/testdata/stub.swift", "readme.md"}},
		{"files, excluding", git.ListFiles, []string{"ios", ":(exclude)ios/b.swift", git.NoTestdata},
			[]string{"ios/a.swift", "ios/new.swift"}},
		{"tracked", git.ListTracked, []string{"*.swift"}, []string{"ios/a.swift", "ios/b.swift"}},
		{"none", git.ListFiles, []string{"android"}, nil},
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

// A commit resolves once, by any name for it, and exports as committed: none of the work tree's edits or new files,
// nor another branch's commits. The export is gone once its use returns, and a use's failure is the export's.
func TestACommitExportsAsCommitted(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("Main", map[string]string{"server/fly.toml": "main\n"})
	repo.RunGit("checkout", "--quiet", "-b", "work")
	hash := repo.Commit("Number the deferred table 0004", map[string]string{"server/0004_deferred.sql": "work\n"})
	fixture.Write(t, repo.Dir, map[string]string{"server/fly.toml": "edited\n", "server/0005_new.sql": "new\n"})
	head, err := git.ResolveCommit(repo.Dir, "HEAD")
	if err != nil {
		t.Fatal(err)
	}
	if want := (git.Commit{Hash: hash, Subject: "Number the deferred table 0004"}); head != want {
		t.Fatalf("ResolveCommit(HEAD) = %+v; want %+v", head, want)
	}
	if head.FormatLabel() != hash[:12] {
		t.Errorf("FormatLabel() = %q; want %q", head.FormatLabel(), hash[:12])
	}
	used := errors.New("use failed")
	var tree string
	err = head.Export(repo.Dir, func(dir string) error {
		tree = dir
		if got, want := fixture.ReadFiles(t, dir), map[string]string{
			"server/fly.toml": "main\n", "server/0004_deferred.sql": "work\n",
		}; !maps.Equal(got, want) {
			t.Errorf("exported %q; want %q", got, want)
		}
		return used
	})
	if !errors.Is(err, used) {
		t.Errorf("Export = %v; want the use's error", err)
	}
	if _, err := os.Stat(tree); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the export %s is still there once its use returned: %v", tree, err)
	}
	if _, err := git.ResolveCommit(repo.Dir, "refs/heads/trunk"); err == nil {
		t.Error("Resolve(refs/heads/trunk) found a branch the repository lacks")
	}
}

func TestOutputCarriesGitsMessage(t *testing.T) {
	t.Parallel()
	_, err := git.RunOutput(t.TempDir(), "rev-parse", "HEAD")
	if err == nil || !strings.Contains(err.Error(), "git rev-parse HEAD") || !strings.Contains(err.Error(), "not a git repository") {
		t.Fatalf("err = %v; want git's own message", err)
	}
}

// FindCommonDir names the main checkout's .git from the main checkout and from a worktree alike.
func TestFindCommonDirIsTheMainCheckoutsGitFromAnyWorktree(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("first", map[string]string{"readme.md": ""})
	worktree := filepath.Join(t.TempDir(), "wt")
	repo.RunGit("worktree", "add", "--quiet", "-b", "side", worktree)
	want, err := filepath.EvalSymlinks(filepath.Join(repo.Dir, ".git"))
	if err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{repo.Dir, worktree} {
		got, err := git.FindCommonDir(dir)
		if err != nil || got != want {
			t.Errorf("FindCommonDir(%s) = %q, %v; want %q", dir, got, err, want)
		}
	}
}
