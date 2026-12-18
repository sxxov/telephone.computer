package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
)

// The check reports each marked file of testdata, a tree laid out like the repository, and nothing else: not
// text that names the formats, text that starts as a DOS header does but holds no PE signature, text that starts with
// a SQLite header's words but no NUL, an image, a file shorter than a magic number, nor one the allowlist names. Each
// file spells its first bytes as a Go string, so the repository holds no executable, archive or database; spell
// writes them into the copy.
func TestFindOnTheFixture(t *testing.T) {
	t.Parallel()
	find := func(root string) ([]findings.Finding, error) {
		var files []string
		err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			rel, err := filepath.Rel(root, path)
			files = append(files, filepath.ToSlash(rel))
			return errors.Join(err, spell(path))
		})
		if err != nil {
			return nil, err
		}
		return Find(root, files, []string{"allowed/tool"})
	}
	fixture.Lint(t, "testdata", driver.SlashMark, nil, find)
}

// An allowance outlives no file: a path the allowlist names that the tree does not hold is a finding at that path, so
// deleting an allowed file without its entry fails the check, and one the tree holds is none.
func TestFindReportsAnAllowedPathTheTreeDoesNotHold(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"README.md": "a database once sat under data/\n"})
	found, err := Find(root, []string{"README.md"}, []string{"README.md", "data/retired.sqlite"})
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 1 || found[0].Pos != "data/retired.sqlite:1" ||
		!strings.Contains(found[0].Message, "allowed but absent") {
		t.Errorf("found %v; want one finding at data/retired.sqlite:1, allowed but absent", found)
	}
}

// spell replaces the Go string a fixture file starts with, when it starts with one, by the bytes the string spells.
func spell(path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	quoted, err := strconv.QuotedPrefix(string(data))
	if err != nil {
		return nil // no string to spell
	}
	raw, err := strconv.Unquote(quoted)
	if err != nil {
		return err
	}
	return os.WriteFile(path, append([]byte(raw), data[len(quoted):]...), 0o600)
}

// The check reads what git lists, tracked or new, never an ignored build folder. A tree without an executable
// passes; one fails it, naming its file.
func TestRun(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("clean", map[string]string{".gitignore": ".build/\n", "README.md": "Mach-O, ELF and PE\n"})
	fixture.Write(t, repo.Dir, map[string]string{".build/core/bin/gomobile": "\xcf\xfa\xed\xfe\x0c\x00\x00\x01"})
	check := func() (int, string) {
		t.Helper()
		files, err := git.ListFiles(repo.Dir)
		if err != nil {
			t.Fatal(err)
		}
		var out, errs strings.Builder
		return run(repo.Dir, files, nil, false, &out, &errs), errs.String()
	}
	if code, errs := check(); code != 0 {
		t.Fatalf("a tree whose only executable is ignored: exit %d, stderr %q", code, errs)
	}
	fixture.Write(t, repo.Dir, map[string]string{"generate": "\xcf\xfa\xed\xfe\x0c\x00\x00\x01"})
	if code, errs := check(); code != 1 || !strings.Contains(errs, "generate:1: a Mach-O executable") {
		t.Fatalf("a new executable at the root: exit %d, stderr %q", code, errs)
	}
}
