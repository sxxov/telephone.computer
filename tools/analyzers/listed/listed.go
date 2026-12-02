// Package listed reports a folder that a test hands go list without naming it through fixture.PrepareListed. go list
// reads the folder in a process of its own, outside what go test keys a cached result on, so without PrepareListed the
// test would pass from its cache after an edit to a file only go list reads, or a file added to a package it loads. A
// t.TempDir folder is outside the module, where go test keys on nothing, so it needs no PrepareListed.
package listed

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in a _test.go file, the folder argument of a call to a lister that is neither a call to
// fixture.PrepareListed or a testing TempDir (isKeyed) nor a variable that every assignment in the package's test files
// gives such a call.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "listed",
	Doc: "reports a folder a test hands go list not named through fixture.PrepareListed: go test would keep the test's " +
		"cached pass after a file there changed",
	Run: run,
})

// A lister is a function that runs go list over a folder it is given, and the index of that folder's argument. A
// function that takes its folder in a struct, such as tidy.Tidy's Root, is not one.
type lister struct {
	Function scope.Function `yaml:"function"`
	Folder   int            `yaml:"folder"`
}

// options are lint.yml's settings for the rule: our listers, and the function that opens each folder under the one it
// returns, so that go test keys the test on them.
type options struct {
	Listers []lister       `yaml:"listers"`
	Listed  scope.Function `yaml:"listed"`
}

var settings = scope.ReadSettings[options](scope.Lint.Analyzers, "listed")

// listers map each lister to its folder's argument: analysistest's runs, which load their packages through
// go/packages, and ours.
var listers = func() map[string]int {
	listers := map[string]int{
		"golang.org/x/tools/go/analysis/analysistest.Run":                   1,
		"golang.org/x/tools/go/analysis/analysistest.RunWithSuggestedFixes": 1,
	}
	for _, l := range settings.Listers {
		listers[string(l.Function)] = l.Folder
	}
	return listers
}()

func run(pass *analysis.Pass) (any, error) {
	var tests []*ast.File
	for _, file := range pass.Files {
		if scope.IsTestFile(pass, file) {
			tests = append(tests, file)
		}
	}
	held := findHeldVariables(pass, tests)
	for _, file := range tests {
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			at, ok := listers[names.FormatFull(typeutil.Callee(pass.TypesInfo, call))]
			if !ok || at >= len(call.Args) {
				return true
			}
			folder := ast.Unparen(call.Args[at])
			if id, ok := folder.(*ast.Ident); ok && held[pass.TypesInfo.ObjectOf(id)] {
				return true
			}
			if !isKeyed(pass, folder) {
				pass.Reportf(folder.Pos(), "name a folder go list reads through fixture.PrepareListed, so that go test reruns "+
					"the test when a file in it changes")
			}
			return true
		})
	}
	return nil, nil
}

// findHeldVariables returns the variables of files that every assignment there gives a keyed call: a variable
// also given anything else, or given one value of several that a call returns, is not held.
func findHeldVariables(pass *analysis.Pass, files []*ast.File) map[types.Object]bool {
	held := map[types.Object]bool{}
	assign := func(lhs []ast.Expr, rhs []ast.Expr) {
		for i, target := range lhs {
			id, ok := ast.Unparen(target).(*ast.Ident)
			if !ok {
				continue
			}
			obj := pass.TypesInfo.ObjectOf(id)
			if obj == nil {
				continue
			}
			was, seen := held[obj]
			held[obj] = len(lhs) == len(rhs) && isKeyed(pass, rhs[i]) && (!seen || was)
		}
	}
	for _, file := range files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.AssignStmt:
				assign(node.Lhs, node.Rhs)
			case *ast.ValueSpec:
				if len(node.Values) > 0 {
					lhs := make([]ast.Expr, len(node.Names))
					for i, name := range node.Names {
						lhs[i] = name
					}
					assign(lhs, node.Values)
				}
			}
			return true
		})
	}
	return held
}

// isKeyed reports whether expr is a call to fixture.PrepareListed, or to the TempDir of testing's T, B, F or TB: a folder
// outside the module, which go test keys on nothing in.
func isKeyed(pass *analysis.Pass, expr ast.Expr) bool {
	call, ok := ast.Unparen(expr).(*ast.CallExpr)
	if !ok {
		return false
	}
	callee := typeutil.Callee(pass.TypesInfo, call)
	if names.FormatFull(callee) == string(settings.Listed) {
		return true
	}
	fn, ok := callee.(*types.Func)
	return ok && fn.Name() == "TempDir" && fn.Pkg() != nil && fn.Pkg().Path() == "testing"
}
