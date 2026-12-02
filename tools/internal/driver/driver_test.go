package driver_test

import (
	"go/ast"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
)

// offline loads a fixture module on its own.
var offline = driver.MakeFixtureEnv("-mod=mod")

// bad reports every function or method declared under the name Bad.
var bad = &analysis.Analyzer{
	Name: "bad",
	Doc:  "reports functions named Bad",
	Run: func(pass *analysis.Pass) (any, error) {
		for _, file := range pass.Files {
			for _, decl := range file.Decls {
				if fn, ok := decl.(*ast.FuncDecl); ok && fn.Name.Name == "Bad" {
					pass.Reportf(fn.Name.Pos(), "named Bad")
				}
			}
		}
		return nil, nil
	},
}

func TestRun(t *testing.T) {
	dir := fixture.PrepareListed(t, filepath.Join("testdata", "fixture"))
	findings, err := driver.Run(dir, offline, []*analysis.Analyzer{bad}, "./...")
	if err != nil {
		t.Fatal(err)
	}
	// Each finding once, though the package is analyzed alone and again with its tests; in file order; keyed by
	// declaration; with paths relative to the folder analyzed.
	want := []baselines.Finding{
		{Key: baselines.Key{Rule: "bad", File: "inner/inner.go", Scope: "T.Bad"}, Pos: "inner/inner.go:5:10", Message: "named Bad"},
		{Key: baselines.Key{Rule: "bad", File: "inner/inner.go", Scope: "Bad"}, Pos: "inner/inner.go:7:6", Message: "named Bad"},
	}
	if !slices.Equal(findings, want) {
		t.Fatalf("Run =\n%v\nwant\n%v", findings, want)
	}
}

// A package that does not type-check fails the run: an analyzer cannot vouch for code it could not load.
func TestRunFailsOnALoadError(t *testing.T) {
	_, err := driver.Run(fixture.PrepareListed(t, filepath.Join("testdata", "broken")), offline, []*analysis.Analyzer{bad},
		"./...")
	if err == nil || !strings.Contains(err.Error(), "do not load") {
		t.Fatalf("Run error = %v, want a load error", err)
	}
}

func TestRunFailsOnNoPackage(t *testing.T) {
	_, err := driver.Run(fixture.PrepareListed(t, filepath.Join("testdata", "fixture")), offline, []*analysis.Analyzer{bad},
		"./nothing/...")
	if err == nil {
		t.Fatal("Run on a pattern matching nothing succeeded")
	}
}
