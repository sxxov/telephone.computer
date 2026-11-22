package sensitive

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// How the flow rule (flow.go) checks the bodies of the encoders, the secrets' consumers (scope.Encoders) and the
// sender (scope.Sender), whose work is to hand a revealed value to another package as it is.

// consumer says decl is an encoder, a secret's consumer or the sender.
func (f *flow) consumer(decl *ast.FuncDecl) bool {
	fn, _ := f.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	return f.encoder(fn) || f.sender(fn)
}

// consumes says call is in the body of an encoder, a consumer or the sender, where another package's function may
// take a revealed value and may hand it back: its results hold what it was handed, as a pure function's (called).
func (f *flow) consumes(call *ast.CallExpr) bool {
	for _, decl := range f.known.Declarations() {
		if decl.Body != nil && decl.Pos() <= call.Pos() && call.End() <= decl.End() {
			return f.consumer(decl)
		}
	}
	return false
}

// consumed says the revealed x may go where its parent, the top of stack, takes it in a consumer's body: into any
// function or method but a sink's (scope.Sink), another package's too; into a local, or another package's struct; and
// back as a result but an error. A package variable, a field of the package's struct and an error may not take it,
// nor what allowed refuses elsewhere.
func (f *flow) consumed(x ast.Expr, m mark, stack []ast.Node, fn *types.Func) bool {
	info := f.pass.TypesInfo
	switch parent := stack[len(stack)-1].(type) {
	case *ast.CallExpr:
		if x == parent.Fun || scope.Sink(info, parent) != "" {
			return x == parent.Fun
		}
		if _, ok := typeutil.Callee(info, parent).(*types.Func); ok {
			return true
		}
		return f.takes(parent, x, m) // a conversion, a builtin, a function value
	case *ast.SelectorExpr: // a method takes its receiver as its call does
		call, ok := stack[len(stack)-2].(*ast.CallExpr)
		return !ok || call.Fun != parent || scope.Sink(info, call) == ""
	case *ast.KeyValueExpr:
		return !f.own(stack[len(stack)-2].(*ast.CompositeLit))
	case *ast.CompositeLit:
		return !f.own(parent)
	case *ast.AssignStmt:
		if slices.Contains(parent.Lhs, x) {
			return true
		}
		for i, lhs := range parent.Lhs {
			held := m
			if len(parent.Lhs) != len(parent.Rhs) {
				held = f.result(x, i)
			} else if parent.Rhs[i] != x {
				continue
			}
			if held != 0 && f.outlives(lhs, held) {
				return false
			}
		}
		return true
	case *ast.ReturnStmt:
		return f.handedBack(x, parent, stack, fn)
	}
	return f.allowed(x, m, stack, fn)
}

// outlives says a consumer's write into lhs keeps what it writes past the call: in a field of the package's struct, a
// package variable, or anywhere else stays says leaves, but another package's field of a local.
func (f *flow) outlives(lhs ast.Expr, m mark) bool {
	switch {
	case f.ownField(lhs):
		return true
	case f.foreignField(lhs):
		return f.localRoot(lhs) == nil
	}
	return !f.stays(lhs, false, m)
}

// consumedForeign says the error x, made outside the content path, may go where its parent, the top of stack, takes
// it in a consumer's body: into any function or method but a sink's, as a revealed value may, and where
// allowedForeign says.
func (f *flow) consumedForeign(x ast.Expr, stack []ast.Node) bool {
	info := f.pass.TypesInfo
	if call, ok := stack[len(stack)-1].(*ast.CallExpr); ok && x != call.Fun && scope.Sink(info, call) == "" {
		if _, ok := typeutil.Callee(info, call).(*types.Func); ok {
			return true
		}
	}
	return f.allowedForeign(x, stack)
}

// handedBack says a consumer's return may hand back x: as a result that holds no error, or as a literal of the
// package's struct, whose fields are checked where the literal sets them.
func (f *flow) handedBack(x ast.Expr, ret *ast.ReturnStmt, stack []ast.Node, fn *types.Func) bool {
	results := fn.Signature().Results()
	for _, node := range slices.Backward(stack) {
		if lit, ok := node.(*ast.FuncLit); ok {
			results = f.pass.TypesInfo.TypeOf(lit).(*types.Signature).Results()
			break
		}
	}
	if len(ret.Results) == results.Len() {
		i := slices.Index(ret.Results, x)
		return !f.holdsError(results.At(i).Type()) || f.ownLiteral(x)
	}
	for i := range results.Len() { // return g(): each of its results
		if f.result(x, i) != 0 && f.holdsError(results.At(i).Type()) {
			return false
		}
	}
	return true
}

// own says lit is a struct the package declares.
func (f *flow) own(lit *ast.CompositeLit) bool {
	_, isStruct := f.pass.TypesInfo.TypeOf(lit).Underlying().(*types.Struct)
	return isStruct && f.keeps(lit)
}

// ownLiteral says x is a literal of a struct the package declares, or its address.
func (f *flow) ownLiteral(x ast.Expr) bool {
	if unary, ok := ast.Unparen(x).(*ast.UnaryExpr); ok && unary.Op == token.AND {
		x = unary.X
	}
	lit, ok := ast.Unparen(x).(*ast.CompositeLit)
	return ok && f.own(lit)
}

// ownField says a write into lhs goes into a field of a struct the package declares.
func (f *flow) ownField(lhs ast.Expr) bool {
	return f.selects(lhs, func(sel *types.Selection) bool {
		return sel != nil && sel.Kind() == types.FieldVal && sel.Obj().Pkg() == f.pass.Pkg
	})
}
