package main

import (
	"io/fs"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
)

// The bans report each marked line of testdata/suppressions, a tree laid out like the repository, and nothing else:
// not SwiftLint's marker in another case, nor outside ios/.
func TestFindOnTheFixture(t *testing.T) {
	t.Parallel()
	root := filepath.Join("..", "testdata", "suppressions")
	marks, err := driver.ReadMarks(root, "", regexp.MustCompile(`// want "([^"]*)"`))
	if err != nil {
		t.Fatal(err)
	}
	if len(marks) == 0 {
		t.Fatal("testdata/suppressions marks no finding")
	}
	var files []string
	err = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		rel, err := filepath.Rel(root, path)
		files = append(files, filepath.ToSlash(rel))
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	found, err := Find(root, files)
	if err != nil {
		t.Fatal(err)
	}
	var findings []baselines.Finding
	for _, f := range found {
		findings = append(findings, baselines.Finding{Pos: f.Pos, Message: f.Message})
	}
	for _, problem := range marks.Compare(findings) {
		t.Error(problem)
	}
}

// The check reads what git lists under ios/, tracked or new, never an ignored build folder, and a tree without ios/
// passes. A command fails it, naming its file and line.
func TestRun(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("no ios", map[string]string{"android/ChatList.kt": "// swiftlint:disable all\n"})
	check := func() (int, string, []string) {
		t.Helper()
		files, err := Files(repo.Dir)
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
}
