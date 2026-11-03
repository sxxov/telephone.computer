package driver_test

import (
	"go/ast"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
)

// fixtureEnv loads a fixture module on its own: no workspace, no network, the local toolchain.
var fixtureEnv = []string{"GOWORK=off", "GOFLAGS=-mod=mod", "GOPROXY=off", "GOTOOLCHAIN=local"}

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
	dir := filepath.Join("testdata", "fixture")
	findings, err := driver.Run(dir, fixtureEnv, []*analysis.Analyzer{bad}, "./...")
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
	_, err := driver.Run(filepath.Join("testdata", "broken"), fixtureEnv, []*analysis.Analyzer{bad}, "./...")
	if err == nil || !strings.Contains(err.Error(), "do not load") {
		t.Fatalf("Run error = %v, want a load error", err)
	}
}

func TestRunFailsOnNoPackage(t *testing.T) {
	_, err := driver.Run(filepath.Join("testdata", "fixture"), fixtureEnv, []*analysis.Analyzer{bad}, "./nothing/...")
	if err == nil {
		t.Fatal("Run on a pattern matching nothing succeeded")
	}
}
