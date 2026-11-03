// Package helpers counts test helpers outside the harness: functions in product tests that call Helper on a
// testing.TB. Every tier fakes time, HTTP, databases and the LLM one way, the harness's, so a helper belongs there.
package helpers

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Harness holds the shared test helpers. The harness names its package here once it is built; until then every
// helper counts.
var Harness []string

// Analyzer reports each function, outside the harness, that marks itself a test helper.
var Analyzer = &analysis.Analyzer{
	Name: "helpers",
	Doc:  "counts test helpers (functions calling t.Helper) in product tests outside the harness",
	Run:  run,
}

var helperMethods = map[string]bool{"(*testing.common).Helper": true, "(testing.TB).Helper": true}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) || scope.Under(pass.Pkg.Path(), Harness...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if !scope.TestFile(pass, file) {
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
