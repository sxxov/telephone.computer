// Package catchall counts what swallows failure in product code, outside tests and generated files: a call to
// recover outside the packages scope.Recovers lists, and an error assigned to the blank identifier anywhere.
package catchall

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports recover() outside scope.Recovers and errors dropped into _.
var Analyzer = &analysis.Analyzer{
	Name: "catchall",
	Doc:  "counts recover() outside scope.Recovers, and errors assigned to _, in product code",
	Run:  run,
}

var errorType = types.Universe.Lookup("error").Type()

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) || scope.Generated(pass.Pkg.Path()) {
		return nil, nil
	}
	recovers := scope.Under(pass.Pkg.Path(), scope.Recovers...)
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) || scope.TestFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CallExpr:
				if ident, ok := ast.Unparen(node.Fun).(*ast.Ident); ok && !recovers {
					if builtin, ok := pass.TypesInfo.Uses[ident].(*types.Builtin); ok && builtin.Name() == "recover" {
						pass.Reportf(node.Pos(), "recover() turns a crash into a value: let it crash, or recover where a "+
							"call or job enters (scope.Recovers)")
					}
				}
			case *ast.AssignStmt:
				for _, lhs := range dropped(pass, node) {
					pass.Reportf(lhs.Pos(), "drops an error: handle it or return it")
				}
			}
			return true
		})
	}
	return nil, nil
}

// dropped returns the blank identifiers an assignment puts an error into.
func dropped(pass *analysis.Pass, assign *ast.AssignStmt) []ast.Expr {
	valueTypes := make([]types.Type, len(assign.Lhs))
	if len(assign.Rhs) == len(assign.Lhs) {
		for i, rhs := range assign.Rhs {
			valueTypes[i] = pass.TypesInfo.TypeOf(rhs)
		}
	} else if tuple, ok := pass.TypesInfo.TypeOf(assign.Rhs[0]).(*types.Tuple); ok && tuple.Len() == len(assign.Lhs) {
		for i := range tuple.Len() {
			valueTypes[i] = tuple.At(i).Type()
		}
	}
	var blanks []ast.Expr
	for i, lhs := range assign.Lhs {
		if ident, ok := lhs.(*ast.Ident); ok && ident.Name == "_" && valueTypes[i] != nil &&
			types.AssignableTo(valueTypes[i], errorType) && !types.Identical(valueTypes[i], types.Typ[types.UntypedNil]) {
			blanks = append(blanks, lhs)
		}
	}
	return blanks
}
