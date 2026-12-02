package main

import (
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
)

// The bans report each marked line of testdata/suppressions, a tree laid out like the repository, and nothing else:
// not SwiftLint's marker in another case, nor outside ios/; not a Kotlin annotation's import or a name in a comment.
func TestFindOnTheFixture(t *testing.T) {
	t.Parallel()
	find := func(root string) ([]baselines.Finding, error) {
		var files []string
		err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			rel, err := filepath.Rel(root, path)
			files = append(files, filepath.ToSlash(rel))
			return err
		})
		if err != nil {
			return nil, err
		}
		return Find(root, files)
	}
	fixture.Lint(t, filepath.Join("..", "testdata", "suppressions"), driver.SlashMark, nil, find)
}

// The check reads what git lists under ios/ and android/, tracked or new, never an ignored build folder, and a tree
// without either passes. A command fails it, naming its file and line.
func TestRun(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("no ios", map[string]string{"server/ChatList.kt": "// swiftlint:disable all\n@Suppress(\"x\")\n"})
	check := func() (int, string, []string) {
		t.Helper()
		files, err := git.ListFiles(repo.Dir, listRoots()...)
		if err != nil {
			t.Fatal(err)
		}
		var out, errs strings.Builder
		code := run(repo.Dir, files, false, &out, &errs)
		return code, errs.String(), files
	}
	if code, errs, files := check(); code != 0 || len(files) != 0 {
		t.Fatalf("a tree without ios/: exit %d, files %q, stderr %q", code, files, errs)
	}
	repo.Commit("ios", map[string]string{
		".gitignore":             "ios/.build/\n",
		"ios/App/ChatList.swift": "let spacing = 0\n",
	})
	fixture.Write(t, repo.Dir, map[string]string{
		"ios/App/Composer.swift":                "let height = 0\n",
		"ios/.build/checkouts/Snapshot/x.swift": "// swiftlint:disable all\n",
	})
	code, errs, files := check()
	if want := []string{"ios/App/ChatList.swift", "ios/App/Composer.swift"}; code != 0 || !slices.Equal(files, want) {
		t.Fatalf("a clean ios/: exit %d, files %q (want %q), stderr %q", code, files, want, errs)
	}
	fixture.Write(t, repo.Dir, map[string]string{"ios/App/Composer.swift": "let height = 0\n// swiftlint: disable all\n"})
	if code, errs, _ := check(); code != 1 || !strings.Contains(errs, "ios/App/Composer.swift:2: a SwiftLint command") {
		t.Fatalf("a new file's command: exit %d, stderr %q", code, errs)
	}
	fixture.Write(t, repo.Dir, map[string]string{"android/app/Chats.kt": "@Suppress(\"MagicNumber\")\nval rows = 3\n"})
	if code, errs, _ := check(); code != 1 || !strings.Contains(errs, "android/app/Chats.kt:1: a @Suppress annotation") {
		t.Fatalf("a new Android file's annotation: exit %d, stderr %q", code, errs)
	}
}
