// Package listed reports a folder that a test hands go list without naming it through fixture.Listed. go list reads
// the folder in a process of its own, outside what go test keys a cached result on, so without Listed the test would
// pass from its cache after an edit to a file only go list reads, or a file added to a package it loads. A t.TempDir
// folder is outside the module, where go test keys on nothing, so it needs no Listed.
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
// fixture.Listed or a testing TempDir (keyed) nor a variable that every assignment in the package's test files gives
// such a call.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "listed",
	Doc: "reports a folder a test hands go list not named through fixture.Listed: go test would keep the test's " +
		"cached pass after a file there changed",
	Run: run,
})

// listers are the functions that run go list over a folder they are given, each mapped to the index of that folder's
// argument: analysistest's runs, which load their packages through go/packages, and ours. A function that takes its
// folder in a struct, such as tidy.Tidy's Root, is not one.
var listers = map[string]int{
	"golang.org/x/tools/go/analysis/analysistest.Run":                   1,
	"golang.org/x/tools/go/analysis/analysistest.RunWithSuggestedFixes": 1,
	scope.Root + "/tools/driver.Run":                                    0,
	scope.Root + "/tools/workspace.ListPackages":                        1,
	scope.Root + "/tools/workspace.ListMatchedPackages":                 1,
	scope.Root + "/tools/workspace.ListUnanalysedPackages":              1,
	scope.Root + "/tools/uncached.Loading":                              1,
}

// listed is fixture.Listed, which opens each folder under the one it returns, so that go test keys the test on them.
const listed = scope.Root + "/tools/internal/fixture.Listed"

func run(pass *analysis.Pass) (any, error) {
	var tests []*ast.File
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) {
			tests = append(tests, file)
		}
	}
	held := heldVariables(pass, tests)
	for _, file := range tests {
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			at, ok := listers[names.Full(typeutil.Callee(pass.TypesInfo, call))]
			if !ok || at >= len(call.Args) {
				return true
			}
			folder := ast.Unparen(call.Args[at])
			if id, ok := folder.(*ast.Ident); ok && held[pass.TypesInfo.ObjectOf(id)] {
				return true
			}
			if !keyed(pass, folder) {
				pass.Reportf(folder.Pos(), "name a folder go list reads through fixture.Listed, so that go test reruns "+
					"the test when a file in it changes")
			}
			return true
		})
	}
	return nil, nil
}

// heldVariables are the variables of files that every assignment there gives a keyed call: a variable
// also given anything else, or given one value of several that a call returns, is not held.
func heldVariables(pass *analysis.Pass, files []*ast.File) map[types.Object]bool {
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
			held[obj] = len(lhs) == len(rhs) && keyed(pass, rhs[i]) && (!seen || was)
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

// keyed reports whether expr is a call to fixture.Listed, or to the TempDir of testing's T, B, F or TB: a folder
// outside the module, which go test keys on nothing in.
func keyed(pass *analysis.Pass, expr ast.Expr) bool {
	call, ok := ast.Unparen(expr).(*ast.CallExpr)
	if !ok {
		return false
	}
	callee := typeutil.Callee(pass.TypesInfo, call)
	if names.Full(callee) == listed {
		return true
	}
	fn, ok := callee.(*types.Func)
	return ok && fn.Name() == "TempDir" && fn.Pkg() != nil && fn.Pkg().Path() == "testing"
}
