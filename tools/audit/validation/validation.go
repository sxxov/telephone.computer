// Package validation counts validation calls outside the boundary packages (RFC 8.3): a call to a method or function
// named Validate or ValidateAll, or to protovalidate. Input is validated once, where it enters.
package validation

import (
	"go/ast"
	"go/types"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each validation call in product code outside scope.Boundaries.
var Analyzer = &analysis.Analyzer{
	Name: "validation",
	Doc:  "counts validation calls outside the boundary packages",
	Run:  run,
}

var names = map[string]bool{"Validate": true, "ValidateAll": true}

var validators = []string{"buf.build/go/protovalidate", "github.com/bufbuild/protovalidate-go"}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) || scope.Under(pass.Pkg.Path(), scope.Boundaries...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if ast.IsGenerated(file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func)
			if ok && (names[fn.Name()] || fn.Pkg() != nil && isValidator(fn.Pkg().Path())) {
				pass.Reportf(call.Pos(), "validates outside a boundary: trust the typed value here")
			}
			return true
		})
	}
	return nil, nil
}

func isValidator(path string) bool {
	for _, validator := range validators {
		if path == validator || strings.HasPrefix(path, validator+"/") {
			return true
		}
	}
	return false
}
