// Package helpers counts test helpers outside the harness: functions in product tests that call Helper on a
// testing.TB, and product files other than tests that import testing. Every tier fakes time, HTTP, databases and the
// LLM one way, the harness's, so a helper belongs there.
package helpers

import (
	"go/ast"
	"go/types"
	"strconv"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each function, outside the harness, that marks itself a test helper, and each file outside the
// harness that imports testing and is no test.
var Analyzer = scope.ConfineMetric(&analysis.Analyzer{
	Name: "helpers",
	Doc:  "counts test helpers (functions calling t.Helper, and non-test files importing testing) outside the harness",
	Run:  run,
})

var helperMethods = map[string]bool{"(*testing.common).Helper": true, "(testing.TB).Helper": true}

func run(pass *analysis.Pass) (any, error) {
	if scope.IsUnder(pass.Pkg.Path(), scope.Harness...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) { // such as the test main that go test writes
			continue
		}
		if !scope.IsTestFile(pass, file) {
			for _, spec := range file.Imports {
				if path, err := strconv.Unquote(spec.Path.Value); err == nil && path == "testing" {
					pass.Reportf(spec.Pos(), "a file that is no test imports testing outside the harness")
				}
			}
			continue
		}
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Body != nil && callsHelper(pass, fn.Body) {
				pass.Reportf(fn.Name.Pos(), "%s is a test helper outside the harness", fn.Name.Name)
			}
		}
	}
	return nil, nil
}

func callsHelper(pass *analysis.Pass, body *ast.BlockStmt) bool {
	found := false
	ast.Inspect(body, func(node ast.Node) bool {
		if sel, ok := node.(*ast.SelectorExpr); ok {
			if fn, ok := pass.TypesInfo.Uses[sel.Sel].(*types.Func); ok && helperMethods[fn.FullName()] {
				found = true
			}
		}
		return !found
	})
	return found
}
