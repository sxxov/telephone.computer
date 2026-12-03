package given

import (
	"go/ast"
	"go/types"
)

// VisitLeaves calls yield once on each distinct leaf expression that can give dst its value, using the same fold as
// Walk.VisitLeaves and Walk.FindUntrusted. It follows conversions, literals, binary expressions, slices and indexes as
// well as the index's values. The underlying walk unwraps parentheses and keeps a constant whole. An index or slice
// takes its value from its operand, and a map literal holds both keys and values. Use Walk for result and open-value
// metadata.
func (x *Index) VisitLeaves(dst ast.Expr, yield func(ast.Expr)) {
	if dst == nil {
		return
	}
	walk := Walk{Index: x, Follow: x.listValueOperands}
	seen := map[ast.Expr]bool{}
	walk.fold(dst, func(l walkLeaf) bool {
		if !seen[l.expr] {
			seen[l.expr] = true
			yield(l.expr)
		}
		return true
	})
}

// listValueOperands gives the expressions a value is made from for the default value fold.
func (x *Index) listValueOperands(expr ast.Expr) ([]ast.Expr, bool) {
	switch expr := expr.(type) {
	case *ast.CallExpr:
		if x.info.Types[expr.Fun].IsType() {
			return expr.Args, true
		}
	case *ast.BinaryExpr:
		return []ast.Expr{expr.X, expr.Y}, true
	case *ast.SliceExpr:
		return []ast.Expr{expr.X}, true
	case *ast.IndexExpr:
		return []ast.Expr{expr.X}, true
	case *ast.CompositeLit:
		_, mapLiteral := x.info.TypeOf(expr).Underlying().(*types.Map)
		var operands []ast.Expr
		for _, element := range expr.Elts {
			if kv, ok := element.(*ast.KeyValueExpr); ok {
				if mapLiteral {
					operands = append(operands, kv.Key)
				}
				element = kv.Value
			}
			operands = append(operands, element)
		}
		return operands, true
	}
	return nil, false
}
