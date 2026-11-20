package given

import (
	"go/ast"
	"go/token"
	"go/types"
)

// What a write through a variable reaches: what a value refers to, and which values a variable given another aliases.

// Reference reports whether a value of type t refers to what a write through it changes: a pointer, slice, map or
// channel.
func Reference(t types.Type) bool {
	switch t.Underlying().(type) {
	case *types.Pointer, *types.Slice, *types.Map, *types.Chan:
		return true
	}
	return false
}

// Aliases reports whether x names a variable, a field or an element, or takes one's address, so that a variable given
// x refers to what x does: what a write through it changes. A composite literal's address is a new value.
func Aliases(info *types.Info, x ast.Expr) bool {
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		_, ok := info.ObjectOf(x).(*types.Var)
		return ok
	case *ast.SelectorExpr:
		if sel := info.Selections[x]; sel != nil {
			return sel.Kind() == types.FieldVal
		}
		_, ok := info.ObjectOf(x.Sel).(*types.Var) // another package's variable
		return ok
	case *ast.IndexExpr, *ast.SliceExpr, *ast.StarExpr:
		return true
	case *ast.UnaryExpr:
		return x.Op == token.AND && Aliases(info, x.X)
	}
	return false
}
