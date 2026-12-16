package main

import (
	"os"
	"path/filepath"
	"testing"
)

// What the key holds: a tracked file's bytes as the work tree has them, committed or not; an untracked file that git
// does not ignore; the run line; the keyed environment. A file the sources leave out, an ignored file, and an agent's
// own variables are not in it.
func TestTheKeyHoldsWhatDecidesTheAnswer(t *testing.T) {
	repo := makeRepo(t)
	job := makeJob(t, repo, makeStore(t), nil)
	args := []string{"go", "vet", "./..."}
	key := func() string {
		t.Helper()
		k, err := job.hashKey(args, "")
		if err != nil {
			t.Fatal(err)
		}
		return k
	}
	start := key()
	for name, change := range map[string]func() (undo func()){
		"an ignored file":     func() func() { return writeFile(t, repo.Dir, "out/built", "x") },
		"a file left out":     func() func() { return writeFile(t, repo.Dir, "plan/ticket.md", "b\n") },
		"an agent's variable": func() func() { return replaceValue(&job.Env, append(job.Env, "CLAUDE_SESSION=1")) },
		"the heavy slot":      func() func() { return replaceValue(&job.Env, append(job.Env, "TELEPHONE_HEAVY_SLOT=/x")) },
	} {
		undo := change()
		if key() != start {
			t.Errorf("%s changed the key", name)
		}
		undo()
	}
	for name, change := range map[string]func() (undo func()){
		"an edit":             func() func() { return writeFile(t, repo.Dir, "main.go", "package main // edited\n") },
		"an untracked file":   func() func() { return writeFile(t, repo.Dir, "new.go", "package main\n") },
		"a deleted file":      func() func() { return removeFile(t, repo.Dir, "main.go") },
		"an executable bit":   func() func() { return changeFileMode(t, repo.Dir, "main.go", 0o755) },
		"the run line":        func() func() { return replaceValue(&args, []string{"go", "vet", "-run", "X", "./..."}) },
		"a keyed variable":    func() func() { return replaceValue(&job.Env, []string{"GOFLAGS=-tags=y"}) },
		"a task's own folder": func() func() { return replaceValue(&job.Task.Dir, filepath.Join(job.Root, "plan")) },
	} {
		undo := change()
		if key() == start {
			t.Errorf("%s left the key as it was", name)
		}
		undo()
		if key() != start {
			t.Errorf("undoing %s left the key changed", name)
		}
	}
	writeFile(t, repo.Dir, "main.go", "package main // committed\n")
	edited := key()
	repo.Commit("edit", nil)
	if key() != edited {
		t.Error("committing an edit changed the key: a file must key by its bytes, wherever git holds them")
	}
	writeFile(t, repo.Dir, "notes.md", "[a](missing.md)\n")
	untracked := key()
	repo.RunGit("add", "notes.md")
	if key() == untracked {
		t.Error("staging an untracked file left the key as it was, though a check of tracked files alone, as " +
			"check:links is, now reads it")
	}
}

// With -base, the key holds the inputs as the merge base holds them too: two branches with the same files, forked
// from mains whose schema differed, key apart, as check:buf's breaking check judges each against its own base.
func TestBaseKeysTheMergeBasesInputs(t *testing.T) {
	keys := map[string]bool{}
	for _, schema := range []string{"old\n", "new\n"} {
		repo := makeRepo(t)
		repo.Commit("main's schema", map[string]string{"schema/a.proto": schema})
		repo.RunGit("checkout", "--quiet", "-b", "branch")
		repo.Commit("the branch's schema", map[string]string{"schema/a.proto": "branch\n"})
		job := makeJob(t, repo, makeStore(t), nil)
		plain, err := job.hashKey([]string{"buf", "lint"}, "")
		if err != nil {
			t.Fatal(err)
		}
		based, err := job.hashKey([]string{"buf", "lint"}, "main")
		if err != nil {
			t.Fatal(err)
		}
		keys["plain "+plain], keys["based "+based] = true, true
	}
	if len(keys) != 3 {
		t.Errorf("keys %v; want one plain key for both branches and two keyed by their bases", keys)
	}
}

// A part's key with base holds its files as the merge base holds them, as the task's does.
func TestBaseKeysAPartsMergeBaseInputs(t *testing.T) {
	keys := map[string]bool{}
	for _, source := range []string{"old\n", "new\n"} {
		repo := makePartsRepo(t)
		repo.Commit("main's a", map[string]string{"a/a.swift": source})
		repo.RunGit("checkout", "--quiet", "-b", "branch")
		repo.Commit("the branch's a", map[string]string{"a/a.swift": "branch\n"})
		job := makePartsJob(t, repo, makeStore(t), nil)
		plain, err := job.hashPartKey(partCommand, "", job.Parts[0])
		if err != nil {
			t.Fatal(err)
		}
		based, err := job.hashPartKey(partCommand, "main", job.Parts[0])
		if err != nil {
			t.Fatal(err)
		}
		keys["plain "+plain], keys["based "+based] = true, true
	}
	if len(keys) != 3 {
		t.Errorf("keys %v; want one plain key for both branches and two keyed by their bases", keys)
	}
}

func changeFileMode(t *testing.T, root, name string, mode os.FileMode) (undo func()) {
	t.Helper()
	path := filepath.Join(root, name)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatal(err)
	}
	return func() {
		if err := os.Chmod(path, info.Mode()); err != nil {
			t.Fatal(err)
		}
	}
}

func replaceValue[T any](at *T, value T) (undo func()) {
	old := *at
	*at = value
	return func() { *at = old }
}

// A part's key holds the files of its own sources and of its task's, its name and the arguments its run adds; not the
// files of another part.
func TestAPartsKeyHoldsItsOwnInputs(t *testing.T) {
	repo := makePartsRepo(t)
	job := makePartsJob(t, repo, makeStore(t), nil)
	key := func() string {
		t.Helper()
		k, err := job.hashPartKey(partCommand, "", job.Parts[0])
		if err != nil {
			t.Fatal(err)
		}
		return k
	}
	start := key()
	undo := writeFile(t, repo.Dir, "b/b.swift", "b edited\n")
	if key() != start {
		t.Error("an edit to another part's files changed the key")
	}
	undo()
	for name, change := range map[string]func() (undo func()){
		"an edit to its files":    func() func() { return writeFile(t, repo.Dir, "a/a.swift", "a edited\n") },
		"an edit to shared files": func() func() { return writeFile(t, repo.Dir, "shared/tool.go", "package x\n") },
		"its arguments":           func() func() { return replaceValue(&job.Parts[0].Args, []string{"-only-testing:z"}) },
		"its name":                func() func() { return replaceValue(&job.Parts[0].Task.Name, "x:z") },
		"the command":             func() func() { return replaceValue(&partCommand[3], "Other") },
		"an untracked file":       func() func() { return writeFile(t, repo.Dir, "a/new.swift", "n\n") },
		"a deleted file":          func() func() { return removeFile(t, repo.Dir, "a/a.swift") },
		"an executable bit":       func() func() { return changeFileMode(t, repo.Dir, "a/a.swift", 0o755) },
		"a keyed variable":        func() func() { return replaceValue(&job.Env, []string{"GOFLAGS=-tags=y"}) },
	} {
		undo := change()
		if key() == start {
			t.Errorf("%s left the key as it was", name)
		}
		undo()
	}
}
