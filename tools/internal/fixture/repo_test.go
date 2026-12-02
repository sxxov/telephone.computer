package fixture_test

import (
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
)

func TestRepo(t *testing.T) {
	t.Parallel()
	r := fixture.NewRepo(t)
	if branch := r.RunGit("symbolic-ref", "--short", "HEAD"); branch != "main" {
		t.Errorf("checked out %q; want main", branch)
	}
	first := r.Commit("First", map[string]string{"a.txt": "a\n"})
	fixture.Write(t, r.Dir, map[string]string{"untracked.txt": "u\n"})
	second := r.Commit("Second", map[string]string{"deep/b.txt": "b\n"})
	if r.RunGit("rev-parse", "HEAD~1") != first || r.RunGit("rev-parse", "HEAD") != second {
		t.Fatalf("history is not First then Second:\n%s", r.RunGit("log", "--oneline"))
	}
	if files := r.RunGit("ls-files"); files != "a.txt\ndeep/b.txt\nuntracked.txt" {
		t.Errorf("committed %q; want every change in the work tree", files)
	}
	if empty := r.Commit("Empty", nil); r.RunGit("rev-parse", "HEAD~1") != second || empty == second {
		t.Error("Commit with nothing changed made no commit")
	}
}

// A folder the test already filled becomes a repository whose files are untracked.
func TestRepoIn(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{"a.txt": "a\n"})
	r := fixture.CreateRepo(t, dir)
	if status := r.RunGit("status", "--porcelain"); status != "?? a.txt" {
		t.Errorf("status %q; want a.txt untracked", status)
	}
	r.Commit("First", nil)
	if files := r.RunGit("ls-files"); files != "a.txt" {
		t.Errorf("committed %q; want the folder's file", files)
	}
}

// Code under test runs git with the machine's configuration; the repository's own still gives it an identity and
// keeps hooks and signing out.
func TestRepoCommitsForCodeUnderTest(t *testing.T) {
	t.Parallel()
	r := fixture.NewRepo(t)
	hook := filepath.Join(r.Dir, ".git", "hooks", "pre-commit")
	fixture.Write(t, r.Dir, map[string]string{".git/hooks/pre-commit": "#!/bin/sh\nexit 1\n"})
	if err := os.Chmod(hook, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := git.Run(r.Dir, "commit", "--quiet", "--allow-empty", "-m", "Plain"); err != nil {
		t.Fatalf("a plain git commit failed: %v", err)
	}
	if who := r.RunGit("log", "-1", "--format=%an <%ae> %G?"); who != "fixture <fixture@example.invalid> N" {
		t.Errorf("committed as %q; want the fixture's identity, unsigned", who)
	}
}
