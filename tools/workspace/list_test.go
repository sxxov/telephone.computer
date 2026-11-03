package workspace_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/driver"
	"telephone.computer/tools/workspace"
)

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
