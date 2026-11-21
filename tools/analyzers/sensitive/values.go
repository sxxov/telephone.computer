package sensitive

import (
	"go/ast"
	"go/types"
)

// What the flow rule's walks (reveal.go) read of an expression and a call.

// literal says x is a composite literal, or its address.
func literal(x ast.Expr) bool {
	switch x := ast.Unparen(x).(type) {
	case *ast.CompositeLit:
		return true
	case *ast.UnaryExpr:
		_, ok := ast.Unparen(x.X).(*ast.CompositeLit)
		return ok
	}
	return false
}

// resultType is the type of call's i'th result.
func resultType(info *types.Info, call *ast.CallExpr, i int) types.Type {
	t := info.TypeOf(call)
	if tuple, ok := t.(*types.Tuple); ok {
		if i >= tuple.Len() {
			return nil
		}
		return tuple.At(i).Type()
	}
	if i > 0 {
		return nil
	}
	return t
}

// resultsOf counts a function declaration's or literal's results.
func (f *flow) resultsOf(callee ast.Node) int {
	switch callee := callee.(type) {
	case *ast.FuncDecl:
		return f.pass.TypesInfo.Defs[callee.Name].(*types.Func).Signature().Results().Len()
	case *ast.FuncLit:
		if sig, ok := f.pass.TypesInfo.TypeOf(callee).(*types.Signature); ok {
			return sig.Results().Len()
		}
	}
	return 0
}

// foreign says x holds an error made outside the content path (errs.go), whose text may hold what it was given.
func (f *flow) foreign(x ast.Expr) bool {
	if f.errs == nil {
		return false
	}
	t := f.pass.TypesInfo.TypeOf(x)
	return t != nil && f.holdsError(t) && !f.errs.clean(x)
}
