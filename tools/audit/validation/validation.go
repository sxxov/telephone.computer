// Package validation counts validation calls outside the boundary packages (RFC 8.3): a call to a method or function
// named Validate or ValidateAll, or to protovalidate. Input is validated once, where it enters.
package validation

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each validation call in product code outside scope.Boundaries.
var Analyzer = scope.ConfineMetric(&analysis.Analyzer{
	Name: "validation",
	Doc:  "counts validation calls outside the boundary packages",
	Run:  run,
})

var names = map[string]bool{"Validate": true, "ValidateAll": true}

func run(pass *analysis.Pass) (any, error) {
	if scope.IsUnder(pass.Pkg.Path(), scope.Boundaries...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func)
			if ok && (names[fn.Name()] || fn.Pkg() != nil && scope.IsUnder(fn.Pkg().Path(), scope.Validators...)) {
				pass.Reportf(call.Pos(), "validates outside a boundary: trust the typed value here")
			}
			return true
		})
	}
	return nil, nil
}
