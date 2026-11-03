package workspace_test

import (
	"path/filepath"
	"slices"
	"strconv"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/workspace"
)

// A file is read when a pattern of some configuration's build matches its package, tests included: the server's Linux
// file and Linux-tagged test are, the core's iOS and !cgo files are not, nor a file in a folder the go command's
// patterns skip, tracked or not. A package under testdata/ that the server links is read by no check, its tests aside.
// Generated code, test data nothing links, and folders not judged are not reported. Each mark sits on a package clause.
func TestUnanalysed(t *testing.T) {
	t.Parallel()
	configurations := []workspace.Configuration{
		{Name: "host", Env: []string{"GOOS=darwin", "CGO_ENABLED=1"}},
		{Name: "linux", Env: []string{"GOOS=linux", "CGO_ENABLED=0"}, Modules: []string{"server"}},
	}
	fixture.Lint(t, filepath.Join("testdata", "unbuilt"), driver.SlashWant, nil,
		func(dir string) ([]baselines.Finding, error) {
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
