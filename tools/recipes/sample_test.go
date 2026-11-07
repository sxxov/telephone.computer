package main

import (
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

// sample is the recipe that shows the format on the real repository.
const sample = "add-recipe"

// TestSampleRecipe checks the sample recipe against this repository: it passes, and hiding any path it names, or
// renaming a symbol it names, makes it fail with that name. It reads the recipe, and mise.toml for the task the recipe
// names, from the repository's root (fixture.Outside).
func TestSampleRecipe(t *testing.T) {
	fixture.Outside(t, "mise.toml")
	tree := os.DirFS(repoRoot(t))
	tasks, err := mise.Tasks(t.Context(), repoRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	file := path.Join(skillsDir, sample, "SKILL.md")
	if got := sampleProblems(t, tree, tasks); len(got) != 0 {
		t.Fatalf("the sample recipe fails on this repository: %v", got)
	}
	src, err := os.ReadFile(fixture.Outside(t, file))
	if err != nil {
		t.Fatal(err)
	}
	c, err := newChecker(tree, tasks)
	if err != nil {
		t.Fatal(err)
	}
	broken := 0
	for _, n := range extract(string(src), path.Dir(file)) {
		_, pending := c.pending[n.key()]
		// Hiding the recipe itself, or the files the checker reads first, tests nothing about the recipe.
		input := file == n.target || strings.HasPrefix(file, n.target+"/") || n.target == agentsFile
		if pending || input || (n.kind != pathName && n.kind != symbolName) {
			continue
		}
		got := sampleProblems(t, editedFS{FS: tree, hide: n.target}, tasks)
		if !strings.Contains(fmt.Sprint(got), n.String()) {
			t.Errorf("with %s hidden: got %v, want a problem naming it", n.target, got)
		}
		broken++
	}
	if broken == 0 {
		t.Fatal("the sample recipe names no path to break")
	}
	t.Logf("hid each of %d names in turn; each failed the check", broken)
	renamed := strings.Replace(string(src), "#classify", "#classifyRenamed", 1)
	got := sampleProblems(t, editedFS{FS: tree, files: map[string]string{file: renamed}}, tasks)
	if !strings.Contains(fmt.Sprint(got), "does not declare classifyRenamed") {
		t.Errorf("with a renamed symbol: got %v, want it reported", got)
	}
}

// sampleProblems checks only the sample recipe; agents.md supplies the pending names.
func sampleProblems(t *testing.T, fsys fs.FS, tasks map[string]mise.Task) []problem {
	t.Helper()
	c, err := newChecker(fsys, tasks)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.recipe(sample); err != nil {
		t.Fatal(err)
	}
	var out []problem
	for _, p := range c.problems {
		if strings.HasPrefix(p.file, path.Join(skillsDir, sample)) {
			out = append(out, p)
		}
	}
	return out
}

// repoRoot is the folder holding go.work, above the test's working directory.
func repoRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.work")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("no go.work above the test's working directory")
		}
		dir = parent
	}
}

// editedFS is fsys with one path (and everything under it) hidden, and some files replaced. A hidden glob (see
// nnnnGlob) hides every file it matches.
type editedFS struct {
	fs.FS
	hide  string
	files map[string]string
}

func (e editedFS) hidden(name string) bool {
	if e.hide == "" {
		return false
	}
	if matched, err := path.Match(nnnnGlob(e.hide), name); err == nil && matched {
		return true
	}
	return name == e.hide || strings.HasPrefix(name, e.hide+"/")
}

func (e editedFS) Open(name string) (fs.File, error) {
	if e.hidden(name) {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
	}
	if s, ok := e.files[name]; ok {
		return fstest.MapFS{name: {Data: []byte(s)}}.Open(name)
	}
	return e.FS.Open(name)
}

func (e editedFS) ReadDir(name string) ([]fs.DirEntry, error) {
	if e.hidden(name) {
		return nil, &fs.PathError{Op: "readdir", Path: name, Err: fs.ErrNotExist}
	}
	entries, err := fs.ReadDir(e.FS, name)
	if err != nil {
		return nil, err
	}
	var out []fs.DirEntry
	for _, d := range entries {
		if !e.hidden(path.Join(name, d.Name())) {
			out = append(out, d)
		}
	}
	return out, nil
}
