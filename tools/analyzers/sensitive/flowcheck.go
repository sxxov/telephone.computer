package sensitive

import (
	"go/ast"
	"go/types"
	"slices"
	"strings"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// revealed says x holds a revealed value.
func (f *flow) revealed(x ast.Expr) bool {
	info := f.pass.TypesInfo
	if t := info.TypeOf(x); t == nil || fact(t) {
		return false
	}
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		v, ok := info.Uses[x].(*types.Var)
		return ok && f.tainted[v]
	case *ast.SelectorExpr:
		sel, ok := info.Selections[x]
		return ok && sel.Kind() == types.FieldVal && f.revealed(x.X)
	case *ast.CallExpr:
		return f.callReveals(x)
	case *ast.BinaryExpr:
		return f.revealed(x.X) || f.revealed(x.Y)
	case *ast.UnaryExpr:
		return f.revealed(x.X)
	case *ast.StarExpr:
		return f.revealed(x.X)
	case *ast.IndexExpr:
		return f.revealed(x.X)
	case *ast.SliceExpr:
		return f.revealed(x.X)
	case *ast.TypeAssertExpr:
		return f.revealed(x.X)
	case *ast.CompositeLit:
		return slices.ContainsFunc(x.Elts, func(elt ast.Expr) bool {
			if kv, ok := elt.(*ast.KeyValueExpr); ok {
				elt = kv.Value
			}
			return f.revealed(elt)
		})
	}
	return false
}

// callReveals says what call returns holds a revealed value: a reveal's, or what a content-path function, a pure
// function or a buffer's method makes of one.
func (f *flow) callReveals(call *ast.CallExpr) bool {
	info := f.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return f.revealed(call.Args[0])
	}
	if b, ok := info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok {
		return b.Name() == "append" && slices.ContainsFunc(call.Args, f.revealed)
	}
	fn := typeutil.StaticCallee(info, call)
	switch {
	case fn == nil || fn.Pkg() == nil || f.encoder(fn):
		return false
	case fn.Pkg().Path() == scope.Sensitive:
		return strings.HasPrefix(fn.Name(), Reveal)
	case mine(fn) && f.returning[fn]:
		return true
	}
	given := slices.ContainsFunc(call.Args, f.revealed)
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok && fn.Signature().Recv() != nil && f.revealed(sel.X) {
		given = true
	}
	return given && (mine(fn) || slices.Contains(pure, fn.Pkg().Path()))
}

// returns marks fn as returning a revealed value when one of its returns, outside its function literals, does. It
// says whether it marked fn.
func (f *flow) returns(decl *ast.FuncDecl) bool {
	fn, ok := f.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	if !ok || f.returning[fn] {
		return false
	}
	ast.Inspect(decl.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			return false
		case *ast.ReturnStmt:
			if slices.ContainsFunc(node.Results, f.revealed) {
				f.returning[fn] = true
			}
		}
		return true
	})
	return f.returning[fn]
}

// check reports each revealed value in decl that goes where it may leave.
func (f *flow) check(decl *ast.FuncDecl) {
	var stack []ast.Node
	ast.Inspect(decl.Body, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		if x, ok := node.(ast.Expr); ok && len(stack) > 0 && f.revealed(x) && !f.allowed(x, stack, decl) {
			f.pass.Reportf(x.Pos(), "a revealed value goes where it may leave the content path: only sensitive.NewText, "+
				"sensitive.NewMedia, the request encoder and facts (a length, a comparison) may take one")
		}
		stack = append(stack, node)
		return true
	})
}

// allowed says the revealed x may go where its parent, the top of stack, takes it.
func (f *flow) allowed(x ast.Expr, stack []ast.Node, decl *ast.FuncDecl) bool {
	info := f.pass.TypesInfo
	switch parent := stack[len(stack)-1].(type) {
	case *ast.CallExpr:
		return x != parent.Fun && f.takes(parent)
	case *ast.SelectorExpr:
		if sel, ok := info.Selections[parent]; ok && sel.Kind() == types.FieldVal {
			return true
		}
		if len(stack) < 2 {
			return false
		}
		call, ok := stack[len(stack)-2].(*ast.CallExpr)
		return ok && call.Fun == parent && f.takes(call)
	case *ast.BinaryExpr, *ast.UnaryExpr, *ast.ParenExpr, *ast.StarExpr, *ast.IndexExpr, *ast.SliceExpr,
		*ast.TypeAssertExpr, *ast.ValueSpec, *ast.RangeStmt, *ast.ExprStmt, *ast.SwitchStmt, *ast.CaseClause,
		*ast.IncDecStmt:
		return true
	case *ast.KeyValueExpr:
		composite, ok := stack[len(stack)-2].(*ast.CompositeLit)
		return ok && f.holds(composite)
	case *ast.CompositeLit:
		return f.holds(parent)
	case *ast.AssignStmt:
		for i, rhs := range parent.Rhs {
			if rhs == x && root(info, parent.Lhs[min(i, len(parent.Lhs)-1)]) == nil {
				return false
			}
		}
		return true
	case *ast.ReturnStmt:
		return !decl.Name.IsExported() || slices.ContainsFunc(stack, func(n ast.Node) bool {
			_, lit := n.(*ast.FuncLit)
			return lit
		})
	}
	return false
}

// holds says a composite literal may hold a revealed value: a slice, array or map, or a struct the content path
// declares.
func (f *flow) holds(composite *ast.CompositeLit) bool {
	t := f.pass.TypesInfo.TypeOf(composite)
	_, isStruct := t.Underlying().(*types.Struct)
	n, ok := types.Unalias(t).(*types.Named)
	return !isStruct || ok && mine(n.Obj())
}

// takes says call may take a revealed argument or receiver: a wrap, the request encoder, a content-path function
// (checked in turn), a builtin other than print, println and panic, a conversion, a pure package's function or method
// (a buffer's among them), a JSON encoder made over a buffer, or its Encode.
func (f *flow) takes(call *ast.CallExpr) bool {
	info := f.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return true
	}
	if b, ok := info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok {
		return b.Name() != "print" && b.Name() != "println" && b.Name() != "panic"
	}
	fn := typeutil.StaticCallee(info, call)
	if fn == nil || fn.Pkg() == nil {
		return false
	}
	switch {
	case fn.FullName() == scope.Sensitive+".NewText", fn.FullName() == scope.Sensitive+".NewMedia":
		return true
	case f.encoder(fn), mine(fn), slices.Contains(pure, fn.Pkg().Path()):
		return true
	case fn.FullName() == "encoding/json.NewEncoder":
		return slices.Contains(buffers, typeName(info.TypeOf(call.Args[0])))
	case fn.FullName() == "(*encoding/json.Encoder).Encode":
		sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr)
		return ok && f.encodesInto(sel.X) != nil
	}
	return false
}
