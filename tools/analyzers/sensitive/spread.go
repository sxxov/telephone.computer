package sensitive

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// How the flow rule (flow.go) marks what holds a revealed value, until no statement marks more.

// spread marks what node makes revealed.
func (f *flow) spread(node ast.Node) {
	info := f.pass.TypesInfo
	switch node := node.(type) {
	case *ast.AssignStmt:
		for i, lhs := range node.Lhs {
			if index, ok := ast.Unparen(lhs).(*ast.IndexExpr); ok { // a map's key is kept
				if _, isMap := info.TypeOf(index.X).Underlying().(*types.Map); isMap {
					f.write(index.X, f.taint(index.Index), true)
				}
			}
			var m mark
			switch {
			case len(node.Lhs) == len(node.Rhs):
				m = f.taint(node.Rhs[i])
				f.source(lhs, node.Rhs[i])
			case i == 0 || isCall(node.Rhs[0]):
				m = f.result(node.Rhs[0], i)
			}
			if node.Tok != token.ASSIGN && node.Tok != token.DEFINE {
				m |= f.taint(lhs)
			}
			f.write(lhs, m, false)
		}
	case *ast.ValueSpec:
		for i, name := range node.Names {
			switch {
			case len(node.Values) == len(node.Names):
				f.write(name, f.taint(node.Values[i]), false)
				f.source(name, node.Values[i])
			case len(node.Values) == 1:
				f.write(name, f.result(node.Values[0], i), false)
			}
		}
	case *ast.RangeStmt:
		f.ranged(node)
	case *ast.IncDecStmt:
		if index, ok := ast.Unparen(node.X).(*ast.IndexExpr); ok {
			if _, isMap := info.TypeOf(index.X).Underlying().(*types.Map); isMap {
				f.write(index.X, f.taint(index.Index), true)
			}
		}
	case *ast.TypeSwitchStmt: // each clause's binding holds what was switched on
		if assign, ok := node.Assign.(*ast.AssignStmt); ok {
			m := f.taint(assign.Rhs[0].(*ast.TypeAssertExpr).X)
			for _, clause := range node.Body.List {
				if v, ok := info.Implicits[clause].(*types.Var); ok {
					f.markVar(v, m)
				}
			}
		}
	case *ast.SendStmt:
		f.write(node.Chan, f.taint(node.Value), true)
	case *ast.CompositeLit:
		f.setFields(node)
	case *ast.CallExpr:
		f.spreadCall(node)
	}
}

func isCall(x ast.Expr) bool {
	_, ok := ast.Unparen(x).(*ast.CallExpr)
	return ok
}

// source records rhs as what lhs, a local variable, was assigned or ranges over.
func (f *flow) source(lhs, rhs ast.Expr) {
	if _, ok := ast.Unparen(lhs).(*ast.Ident); !ok { // a write into a field or an element assigns no variable
		return
	}
	if v := root(f.pass.TypesInfo, lhs); v != nil && !slices.Contains(f.sources[v], rhs) {
		f.sources[v] = append(f.sources[v], rhs)
	}
}

// ranged marks a range's key and value: a revealed string's runes, a revealed map's keys, a revealed container's
// elements, but a number in a container no conversion of content filled. A container's element is an alias of what
// it ranges over (source), as a channel's is of the channel.
func (f *flow) ranged(node *ast.RangeStmt) {
	t := f.pass.TypesInfo.TypeOf(node.X)
	m := f.taint(node.X)
	switch u := t.Underlying().(type) {
	case *types.Map:
		f.write(node.Key, m, false)
		f.write(node.Value, f.element(node.X, u.Elem(), m), false)
		f.source(node.Value, node.X)
	case *types.Chan:
		f.write(node.Key, f.element(node.X, u.Elem(), m), false)
		f.source(node.Key, node.X)
	case *types.Slice:
		f.write(node.Value, f.element(node.X, u.Elem(), m), false)
		f.source(node.Value, node.X)
	case *types.Array:
		f.write(node.Value, f.element(node.X, u.Elem(), m), false)
		f.source(node.Value, node.X)
	case *types.Pointer:
		if array, ok := u.Elem().Underlying().(*types.Array); ok {
			f.write(node.Value, f.element(node.X, array.Elem(), m), false)
			f.source(node.Value, node.X)
		}
	case *types.Basic:
		if u.Info()&types.IsString != 0 {
			f.write(node.Value, m, false)
		}
	case *types.Signature: // an iterator yields what it was made from
		f.write(node.Key, m, false)
		f.write(node.Value, m, false)
	}
}

// element is what an element of type t of the container x holds: a number only what a conversion put there.
func (f *flow) element(x ast.Expr, t types.Type, m mark) mark {
	if names.Number(t) {
		return f.expr(x)
	}
	return m
}

// setFields marks the fields a struct literal sets.
func (f *flow) setFields(lit *ast.CompositeLit) {
	st, ok := f.pass.TypesInfo.TypeOf(lit).Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i, elt := range lit.Elts {
		field, value := st.Field(min(i, st.NumFields()-1)), elt
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			field, _ = f.pass.TypesInfo.ObjectOf(names.Ident(kv.Key)).(*types.Var)
			value = kv.Value
		}
		if field != nil {
			f.markField(field, f.taint(value))
		}
	}
}

// spreadCall marks what a call makes revealed: its destinations, a buffer it writes into, and the parameters of the
// package's functions it calls, and their callers' arguments by what they write through those parameters.
func (f *flow) spreadCall(call *ast.CallExpr) {
	info := f.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return
	}
	if b, ok := info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok {
		switch {
		case b.Name() == "copy" && len(call.Args) == 2:
			f.write(call.Args[0], f.taint(call.Args[1]), true)
		case b.Name() == "append" && len(call.Args) > 1: // into the backing array the first argument shares
			var m mark
			for _, arg := range call.Args[1:] {
				m |= f.taint(arg)
			}
			f.write(call.Args[0], m, true)
		}
		return
	}
	fn := typeutil.StaticCallee(info, call)
	sel, _ := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	if i, ok := f.destination(fn, sel); ok && i < len(call.Args) {
		f.into(call.Args[i], f.given(call, i))
	}
	f.buffer(call)
	if fn != nil && fn.Pkg() == f.pass.Pkg && !f.encoder(fn) && !f.sender(fn) {
		sig := fn.Origin().Signature()
		for i, arg := range call.Args {
			if params := sig.Params(); params.Len() > 0 {
				p := params.At(min(i, params.Len()-1))
				f.markVar(p, f.taint(arg))
				f.write(arg, f.outs[p], reference(info.TypeOf(arg)))
			}
		}
		if recv := sig.Recv(); recv != nil && sel != nil {
			f.markVar(recv, f.taint(sel.X))
			f.write(sel.X, f.outs[recv], reference(info.TypeOf(sel.X)))
		}
	}
	for _, callee := range f.followed(call) {
		if params := f.paramsOf(callee); params.Len() > 0 {
			for i, arg := range call.Args {
				f.markVar(params.At(min(i, params.Len()-1)), f.taint(arg))
			}
		}
	}
	if fn != nil && fn.Pkg() != f.pass.Pkg && isPure(fn) { // a pure function runs what it is given with the rest
		callees, _ := f.funcArgs(call)
		for _, callee := range callees {
			for p := range f.paramsOf(callee).Variables() {
				f.markVar(p, f.given(call, -1))
			}
			if lit, ok := callee.(*ast.FuncLit); ok {
				f.kept[lit] = true
			}
		}
	}
}

// paramsOf are a function declaration's or literal's parameters.
func (f *flow) paramsOf(callee ast.Node) *types.Tuple {
	switch callee := callee.(type) {
	case *ast.FuncDecl:
		return f.pass.TypesInfo.Defs[callee.Name].(*types.Func).Signature().Params()
	case *ast.FuncLit:
		if sig, ok := f.pass.TypesInfo.TypeOf(callee).(*types.Signature); ok {
			return sig.Params()
		}
	}
	return types.NewTuple()
}

// destination is the argument fn writes into (destinations), or a Read or ReadAt method's first.
func (f *flow) destination(fn *types.Func, sel *ast.SelectorExpr) (int, bool) {
	if fn != nil {
		if i, ok := destinations[fn.FullName()]; ok {
			return i, true
		}
	}
	if sel != nil && (sel.Sel.Name == "Read" || sel.Sel.Name == "ReadAt") {
		if s := f.pass.TypesInfo.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			return 0, true
		}
	}
	return 0, false
}

// given is what a call's arguments but the one at skip, and its receiver, hold.
func (f *flow) given(call *ast.CallExpr, skip int) mark {
	var m mark
	for i, arg := range call.Args {
		if i != skip {
			m |= f.taint(arg)
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
		if s := f.pass.TypesInfo.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			m |= f.taint(sel.X)
		}
	}
	return m
}

// followed are the function literals and declarations a call of a function-typed parameter may run, or none when one
// of its callers passes something else.
func (f *flow) followed(call *ast.CallExpr) []ast.Node {
	ident, ok := ast.Unparen(call.Fun).(*ast.Ident)
	if !ok {
		return nil
	}
	v, ok := f.pass.TypesInfo.Uses[ident].(*types.Var)
	if !ok || f.unknown[v] {
		return nil
	}
	return f.callees[v]
}

// buffer marks the in-memory buffer a call writes a revealed value into: a buffer's own, or a JSON encoder's over one.
func (f *flow) buffer(call *ast.CallExpr) {
	sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	if !ok {
		return
	}
	var m mark
	for _, arg := range call.Args {
		m |= f.taint(arg)
	}
	switch receiver := typeName(f.pass.TypesInfo.TypeOf(sel.X)); {
	case slices.Contains(buffers, receiver):
		f.write(sel.X, m, false)
	case receiver == "encoding/json.Encoder":
		if buf := f.encodesInto(sel.X); buf != nil {
			f.markVar(buf, m)
		}
	}
}

// encodesInto is the in-memory buffer a JSON encoder variable was made over, or nil.
func (f *flow) encodesInto(x ast.Expr) *types.Var {
	v := root(f.pass.TypesInfo, x)
	if v == nil || len(f.sources[v]) != 1 {
		return nil
	}
	call, ok := ast.Unparen(f.sources[v][0]).(*ast.CallExpr)
	if !ok || len(call.Args) != 1 {
		return nil
	}
	if fn := typeutil.StaticCallee(f.pass.TypesInfo, call); fn == nil || fn.FullName() != "encoding/json.NewEncoder" {
		return nil
	}
	if buf := root(f.pass.TypesInfo, call.Args[0]); buf != nil && slices.Contains(buffers, typeName(buf.Type())) {
		return buf
	}
	return nil
}

// returns marks what decl's returns, and its function literals', hand back: their results, and their named results.
func (f *flow) returns(decl *ast.FuncDecl) {
	fn, ok := f.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	if !ok {
		return
	}
	f.returnsOf(decl.Body, fn.Signature().Results(), func(i int, m mark) { f.markResult(fn, i, m) })
}

func (f *flow) returnsOf(body *ast.BlockStmt, results *types.Tuple, put func(int, mark)) {
	ast.Inspect(body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			if sig, ok := f.pass.TypesInfo.TypeOf(node).(*types.Signature); ok {
				f.returnsOf(node.Body, sig.Results(), func(i int, m mark) { f.markLit(node, sig.Results().Len(), i, m) })
			}
			return false
		case *ast.ReturnStmt:
			switch {
			case len(node.Results) == results.Len():
				for i, x := range node.Results {
					put(i, f.taint(x))
				}
			case len(node.Results) == 1:
				for i := range results.Len() {
					put(i, f.result(node.Results[0], i))
				}
			}
		}
		return true
	})
	for i := range results.Len() {
		put(i, f.vars[results.At(i)])
	}
}

func (f *flow) markLit(lit *ast.FuncLit, n, i int, m mark) {
	if m == 0 {
		return
	}
	if f.lits[lit] == nil {
		f.lits[lit] = make([]mark, n)
	}
	if f.lits[lit][i]|m != f.lits[lit][i] {
		f.lits[lit][i] |= m
		f.changed = true
	}
}
