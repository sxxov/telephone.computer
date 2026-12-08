package given

import (
	"go/ast"
	"go/token"
	"go/types"
)

// FindRootVariable returns the variable expr names through fields, indexes, slices, dereferences and address-taking,
// or nil.
func (x *Index) FindRootVariable(expr ast.Expr) *types.Var {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		v, _ := x.info.ObjectOf(expr).(*types.Var)
		return v
	case *ast.SelectorExpr:
		if sel := x.info.Selections[expr]; sel != nil && sel.Kind() == types.FieldVal {
			return x.FindRootVariable(expr.X)
		}
	case *ast.IndexExpr:
		return x.FindRootVariable(expr.X)
	case *ast.StarExpr:
		return x.FindRootVariable(expr.X)
	case *ast.SliceExpr:
		return x.FindRootVariable(expr.X)
	case *ast.UnaryExpr:
		if expr.Op == token.AND {
			return x.FindRootVariable(expr.X)
		}
	}
	return nil
}
