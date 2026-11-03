package workspace_test

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/workspace"
)

// A file is read when a pattern of some configuration's build matches its package, tests included: the server's Linux
// file and Linux-tagged test are, the core's iOS and !cgo files are not, nor a file in a folder the go command's
// patterns skip, tracked or not. A package of ours that a build or only its test links, and no pattern matches, is read
// by no check: one under testdata/, gen/ there too, one through a symlink named gen, and a module a go.mod replaces
// with a folder, under testdata/ or outside the modules. The linked package's own tests are not linked. Generated code
// in gen/, test data nothing links, and folders not judged are not reported. Each mark sits on a package clause.
func TestUnanalysed(t *testing.T) {
	t.Parallel()
	configurations := []workspace.Configuration{
		{Name: "host", Env: []string{"GOOS=darwin", "CGO_ENABLED=1"}},
		{Name: "linux", Env: []string{"GOOS=linux", "CGO_ENABLED=0"}, Modules: []string{"server"}},
	}
	fixture.Lint(t, filepath.Join("testdata", "unbuilt"), driver.SlashWant, nil,
		func(dir string) ([]baselines.Finding, error) {
			// server/gen's files stay where the server links them, through a symlink to a folder under testdata/
			linked, moved := filepath.Join(dir, "server", "gen"), filepath.Join(dir, "server", "testdata", "sneak")
			if err := os.Rename(linked, moved); err != nil {
				return nil, err
			}
			if err := os.Symlink(filepath.Join("testdata", "sneak"), linked); err != nil {
				return nil, err
			}
			fixture.RepoIn(t, dir).Git("add", "--all", "--", ".", ":(exclude)server/new_ios.go")
			unread, err := workspace.Unanalysed(t.Context(), dir, configurations, "core", "server")
			var found []baselines.Finding
			for _, file := range unread {
				message := "unbuilt"
				if file.Linked {
					message = "linked"
				}
				found = append(found, baselines.Finding{Pos: file.File + ":" + strconv.Itoa(file.Line), Message: message})
			}
			return found, err
		})
}

// List fails on a package go list cannot load, naming it, as check:licence and tidy rely on.
func TestListFailsOnAnUnloadablePackage(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{
		"go.mod":  "module example.test/broken\n\ngo 1.27.0\n",
		"main.go": "package broken\n\nimport _ \"example.test/broken/missing\"\n",
	})
	if packages, err := workspace.List(t.Context(), dir, driver.FixtureEnv(), false, "."); err == nil ||
		!strings.Contains(err.Error(), "example.test/broken/missing") {
		t.Fatalf("List = %v, %v; want an error naming the missing package", packages, err)
	}
}

// List returns the build's import graph, and with tests also what the tests link.
func TestList(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		tests bool
		links bool // whether example.test/graph/only, which only graph's test imports, is listed
	}{{tests: false, links: false}, {tests: true, links: true}} {
		packages, err := workspace.List(t.Context(), "testdata/graph", driver.FixtureEnv("-mod=mod"), tc.tests, ".")
		if err != nil {
			t.Fatal(err)
		}
		listed := slices.ContainsFunc(packages, func(pkg workspace.Package) bool {
			return pkg.ImportPath == "example.test/graph/only" && pkg.Module != nil && pkg.Module.Path == "example.test/graph"
		})
		if listed != tc.links {
			t.Errorf("tests=%v: example.test/graph/only listed %v, want %v (%v)", tc.tests, listed, tc.links, packages)
		}
	}
}
