package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// What the flow rule (flow.go) says a value holds, from what it marked.

// taint is what x holds. A bool holds nothing, and a number only what a conversion of a revealed value put in it; a
// composite literal holds what its elements hold; any other value what the rule followed into it, and what its type's
// fields hold.
func (f *flow) taint(x ast.Expr) mark { return f.taintAs(x, f.pass.TypesInfo.TypeOf(x)) }

func (f *flow) taintAs(x ast.Expr, t types.Type) mark {
	tv := f.pass.TypesInfo.Types[x]
	switch {
	case t == nil || tv.Value != nil || tv.IsNil() || tv.IsType() || names.Boolean(t):
		return 0
	case names.Number(t):
		return f.number(x)
	case literal(x):
		return f.expr(x)
	}
	return f.expr(x) | f.typed(t)
}

// typed is what any value of type t holds: what its fields hold, and on the content path, an http.Response what its
// Body does.
func (f *flow) typed(t types.Type) mark {
	m := f.holds(t)
	if f.content && typeName(t)+".Body" == answerBody {
		m |= answered
	}
	return m
}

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

// number is what a number holds: what the conversions and the arithmetic that made it put there. A field of a number
// holds only what was written to it, so a number decoded into a struct is a fact.
func (f *flow) number(x ast.Expr) mark {
	if sel, ok := ast.Unparen(x).(*ast.SelectorExpr); ok {
		if s := f.pass.TypesInfo.Selections[sel]; s != nil && s.Kind() == types.FieldVal {
			return f.fields[s.Obj().(*types.Var).Origin()]
		}
		return 0
	}
	return f.expr(x)
}

// expr is what x holds by what the rule followed into it.
func (f *flow) expr(x ast.Expr) mark {
	info := f.pass.TypesInfo
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		if v, ok := info.ObjectOf(x).(*types.Var); ok {
			return f.vars[v]
		}
	case *ast.SelectorExpr:
		return f.selected(x)
	case *ast.CallExpr:
		if tuple, ok := info.TypeOf(x).(*types.Tuple); ok {
			var m mark
			for i := range tuple.Len() {
				m |= f.result(x, i)
			}
			return m
		}
		return f.result(x, 0)
	case *ast.BinaryExpr:
		return f.taint(x.X) | f.taint(x.Y)
	case *ast.UnaryExpr:
		return f.taint(x.X)
	case *ast.StarExpr:
		return f.taint(x.X)
	case *ast.IndexExpr:
		return f.taint(x.X)
	case *ast.SliceExpr:
		return f.taint(x.X)
	case *ast.TypeAssertExpr:
		return f.taint(x.X)
	case *ast.CompositeLit:
		var m mark
		for _, elt := range x.Elts {
			if kv, ok := elt.(*ast.KeyValueExpr); ok {
				m |= f.taint(kv.Key)
				elt = kv.Value
			}
			m |= f.taint(elt)
		}
		return m
	}
	return 0
}

// selected is what a selector holds: a field what was written to it, and another package's field also what its value
// holds; a field of an error made outside the content path, or the Body of an answer read on it, is revealed. A method
// value holds what its receiver does.
func (f *flow) selected(x *ast.SelectorExpr) mark {
	sel, ok := f.pass.TypesInfo.Selections[x]
	switch {
	case !ok: // a package's variable: no flow follows another package's
		return 0
	case sel.Kind() != types.FieldVal:
		return f.taint(x.X)
	}
	field := sel.Obj().(*types.Var)
	m := f.fields[field.Origin()]
	if field.Pkg() != f.pass.Pkg {
		m |= f.expr(x.X)
		if f.foreign(x.X) {
			m |= revealed
		}
		if f.content && fieldName(sel) == answerBody {
			m |= answered
		}
	}
	return m
}

// fieldName is a field's package path, struct and name: net/http.Response.Body.
func fieldName(sel *types.Selection) string {
	return typeName(sel.Recv()) + "." + sel.Obj().Name()
}

// holds is what a value of type t holds through the fields the rule marked: a struct's, through pointers, slices,
// arrays, maps and channels.
func (f *flow) holds(t types.Type) mark {
	if m, ok := f.held[t]; ok {
		return m
	}
	m := f.holdsIn(t, map[types.Type]bool{})
	f.held[t] = m
	return m
}

func (f *flow) holdsIn(t types.Type, seen map[types.Type]bool) mark {
	if t == nil || seen[t] {
		return 0
	}
	seen[t] = true
	switch u := types.Unalias(t).(type) {
	case *types.Tuple:
		var m mark
		for v := range u.Variables() {
			m |= f.holdsIn(v.Type(), seen)
		}
		return m
	case *types.Pointer:
		return f.holdsIn(u.Elem(), seen)
	case *types.Slice:
		return f.holdsIn(u.Elem(), seen)
	case *types.Array:
		return f.holdsIn(u.Elem(), seen)
	case *types.Chan:
		return f.holdsIn(u.Elem(), seen)
	case *types.Map:
		return f.holdsIn(u.Key(), seen) | f.holdsIn(u.Elem(), seen)
	case *types.Named:
		return f.holdsIn(u.Underlying(), seen)
	case *types.Struct:
		var m mark
		for field := range u.Fields() {
			m |= f.fields[field.Origin()] | f.holdsIn(field.Type(), seen)
		}
		return m
	}
	return 0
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

// result is what x's i'th result holds: a call's, or a comma-ok expression's value (a map's element, a type
// assertion's, a receive's).
func (f *flow) result(x ast.Expr, i int) mark {
	info := f.pass.TypesInfo
	call, ok := ast.Unparen(x).(*ast.CallExpr)
	if !ok {
		if tuple, isTuple := info.TypeOf(x).(*types.Tuple); isTuple && i == 0 {
			return f.taintAs(x, tuple.At(0).Type())
		} else if !isTuple && i == 0 {
			return f.taint(x)
		}
		return 0
	}
	if info.Types[call.Fun].IsType() {
		return f.taint(call.Args[0])
	}
	t := resultType(info, call, i)
	if t == nil || names.Boolean(t) {
		return 0
	}
	if b, ok := info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok {
		var m mark
		if b.Name() == "append" || b.Name() == "min" || b.Name() == "max" {
			for _, arg := range call.Args {
				m |= f.taint(arg)
			}
		}
		return m
	}
	fn := typeutil.StaticCallee(info, call)
	sel, _ := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	switch {
	case sel != nil && sel.Sel.Name == "Error" && len(call.Args) == 0 && (fn == nil || fn.Pkg() != f.pass.Pkg) &&
		info.Selections[sel] != nil:
		if f.taint(sel.X) != 0 || f.foreign(sel.X) { // the text of an error that holds content, or may
			return revealed
		}
		return 0
	case fn == nil:
		var m mark
		for _, callee := range f.followed(call) {
			m |= f.calleeResult(callee, i)
		}
		return m
	case f.reveals(fn):
		return revealed
	case f.sender(fn):
		return 0
	case f.encoder(fn):
		if f.content && !holdsError(t, map[types.Type]bool{}) {
			return revealed
		}
		return 0
	case fn.Pkg() == f.pass.Pkg:
		if r := f.returning[fn.Origin()]; i < len(r) {
			return r[i]
		}
		return 0
	case !isPure(fn), holdsError(t, map[types.Type]bool{}) && fn.Pkg().Path() != "errors":
		return 0
	case names.Number(t): // a count, an index, a number parsed: a fact, unless made of numbers that are not
		var m mark
		for _, arg := range call.Args {
			if names.Number(f.pass.TypesInfo.TypeOf(arg)) {
				m |= f.taint(arg)
			}
		}
		return m
	}
	m := f.given(call, -1)
	callees, _ := f.funcArgs(call)
	for _, callee := range callees {
		for i := range f.resultsOf(callee) {
			m |= f.calleeResult(callee, i)
		}
	}
	return m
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

// calleeResult is what a followed function's i'th result holds.
func (f *flow) calleeResult(callee ast.Node, i int) mark {
	var r []mark
	switch callee := callee.(type) {
	case *ast.FuncDecl:
		r = f.returning[f.pass.TypesInfo.Defs[callee.Name].(*types.Func)]
	case *ast.FuncLit:
		r = f.lits[callee]
	}
	if i < len(r) {
		return r[i]
	}
	return 0
}

// foreign says x holds an error made outside the content path (errs.go), whose text may hold what it was given.
func (f *flow) foreign(x ast.Expr) bool {
	if f.errs == nil {
		return false
	}
	t := f.pass.TypesInfo.TypeOf(x)
	return t != nil && f.errs.holdsError(t) && !f.errs.clean(x)
}
