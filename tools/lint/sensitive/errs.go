package sensitive

import (
	"go/ast"
	"go/types"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
)

// The content path's errors (RFC §7.4, T7), in server/ingest and server/llm outside tests and generated code; the
// content path holds no generated code, since the analyzer refuses a generated package there (checkGenerated). An
// error made outside them may print what it was given, so the rule reports a return of a value that holds an error
// (holdsError: an error, a type that implements error, an interface that may be one, or a content-path struct with
// such a field) that may have been made elsewhere, unless sensitive.WrapErr wraps it: what another package's function
// or method returns, what any interface's method returns (the content path's own interfaces' too, whose
// implementations may be anyone's), what recover returns, a package variable or a field of another package, an open
// variable (given.Index.IsOpened: a parameter of a function literal not called in place or of a function whose callers
// are unknown, a receiver, an exported field, one whose address is taken), errors.New of anything but a constant, and
// errors.Join, fmt.Errorf or another package's error literal given anything but constants, numbers, bools and clean
// errors. A function or literal whose callers are unknown that hands them such an error through a parameter is
// reported where it writes it. A function literal handed to another package returns to that package's code, so its
// returns are not reported.
//
// It judges each by a walk over what the package gives its values (tools/internal/given): local variables
// by every assignment, write into a part, send, errors.As target, range and type-switch binding; the parameters of
// functions the package only calls, through their calls, and what such a function writes through a parameter back to
// its callers' arguments; named results by every assignment and return, and a deferred call that may set one after
// any return; the package's unexported struct fields by every store and literal, so a field is clean only when each
// is; and another content-path package's field by what it is read from. The content path's own functions count as
// clean, since their own returns are checked in turn. The flow rule (flow.go) asks it which errors are foreign, and
// reports them wherever else they go.

// errs checks one content-path package's returns.
type errs struct {
	*index
	walk given.Walk
	// handed are the function literals handed to another package.
	handed map[*ast.FuncLit]bool
}

// checkErrs reports each return of an error that may be foreign, in the files its walk's index holds (neither tests
// nor generated code, whose values the index does not show), and returns the rule for the flow rule to ask.
func checkErrs(x *index) *errs {
	e := &errs{index: x, handed: map[*ast.FuncLit]bool{}}
	e.walk = given.Walk{Index: x.pass.ResultOf[given.Analyzer].(*given.Index), Follow: e.follow, Leaf: e.isLeaf}
	for _, file := range e.walk.Files() {
		e.recordHanded(file)
	}
	for _, file := range e.walk.Files() {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.FuncDecl:
				if fn, ok := x.pass.TypesInfo.Defs[node.Name].(*types.Func); ok && node.Body != nil {
					e.reportReturns(fn.Signature(), node.Type, node.Body)
					e.reportHandBacks(node.Type.Params)
				}
			case *ast.FuncLit:
				if sig, ok := x.pass.TypesInfo.TypeOf(node).(*types.Signature); ok && !e.handed[node] {
					e.reportReturns(sig, node.Type, node.Body)
					e.reportHandBacks(node.Type.Params)
				}
			}
			return true
		})
	}
	return e
}

// recordHanded records the function literals file hands to another package: assigned to its field, set in its struct
// literal, or passed to its function.
func (e *errs) recordHanded(file *ast.File) {
	info := e.pass.TypesInfo
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			for i, lhs := range node.Lhs {
				if field, ok := ast.Unparen(lhs).(*ast.SelectorExpr); ok && !isMine(info.ObjectOf(field.Sel)) {
					e.recordHandedLiteral(node.Rhs[min(i, len(node.Rhs)-1)])
				}
			}
		case *ast.CompositeLit:
			if named, ok := types.Unalias(info.TypeOf(node)).(*types.Named); ok && !isMine(named.Obj()) {
				for _, elt := range node.Elts {
					if kv, ok := elt.(*ast.KeyValueExpr); ok {
						elt = kv.Value
					}
					e.recordHandedLiteral(elt)
				}
			}
		case *ast.CallExpr:
			if fn := typeutil.StaticCallee(info, node); fn != nil && !isMine(fn) {
				for _, arg := range node.Args {
					e.recordHandedLiteral(arg)
				}
			}
		}
		return true
	})
}

// recordHandedLiteral records x when it is a function literal handed to another package: what it returns goes to that
// package's code, whose results are foreign where the content path receives them.
func (e *errs) recordHandedLiteral(x ast.Expr) {
	if lit, ok := ast.Unparen(x).(*ast.FuncLit); ok {
		e.handed[lit] = true
	}
}

// reportHandBacks reports what a function writes through each of its open parameters (given.Index.IsOpened: its callers
// are unknown), which reaches callers the rule cannot see.
func (e *errs) reportHandBacks(params *ast.FieldList) {
	for _, field := range params.List {
		for _, name := range field.Names {
			v, _ := e.pass.TypesInfo.Defs[name].(*types.Var)
			if v == nil || !e.walk.IsOpened(v) {
				continue
			}
			for _, rhs := range e.walk.ListWritten(v) {
				if e.holdsError(e.pass.TypesInfo.TypeOf(rhs)) && !e.isClean(rhs) {
					e.pass.Reportf(rhs.Pos(), "hands its caller, through a parameter, an error made outside "+
						"server/ingest and server/llm, whose text may hold what it was given: wrap it in "+
						"sensitive.WrapErr where it enters")
				}
			}
		}
	}
}

// reportReturns reports each return in body, outside its function literals, of an error that may be foreign: a result,
// a named result a bare return returns, and a named result a deferred call may set after any return
// (given.Index.IsLate).
func (e *errs) reportReturns(sig *types.Signature, ftype *ast.FuncType, body *ast.BlockStmt) {
	results := sig.Results()
	var named, late []*ast.Ident
	if ftype.Results != nil {
		for _, field := range ftype.Results.List {
			for _, name := range field.Names {
				named = append(named, name)
				if v, _ := e.pass.TypesInfo.Defs[name].(*types.Var); v != nil && e.walk.IsLate(v) {
					late = append(late, name)
				}
			}
		}
	}
	foreign := func(names []*ast.Ident) bool {
		for _, name := range names {
			if e.holdsError(e.pass.TypesInfo.TypeOf(name)) && !e.isClean(name) {
				return true
			}
		}
		return false
	}
	ast.Inspect(body, func(node ast.Node) bool {
		ret, ok := node.(*ast.ReturnStmt)
		switch {
		case !ok:
			_, lit := node.(*ast.FuncLit)
			return !lit
		case len(ret.Results) == results.Len():
			reported := false
			for i, x := range ret.Results {
				if e.holdsError(results.At(i).Type()) && !e.isClean(x) {
					e.reportForeignError(x)
					reported = true
				}
			}
			if !reported && len(ret.Results) > 0 && foreign(late) {
				e.reportForeignError(ret)
			}
		case len(ret.Results) == 0:
			for _, name := range named {
				if foreign([]*ast.Ident{name}) {
					e.reportForeignError(ret)
				}
			}
		case len(ret.Results) == 1 && e.holdsError(results) && !e.isClean(ret.Results[0]) || foreign(late):
			e.reportForeignError(ret)
		}
		return true
	})
}

func (e *errs) reportForeignError(at ast.Node) {
	e.pass.Reportf(at.Pos(), "returns an error made outside server/ingest and server/llm, whose text may hold what it "+
		"was given: wrap it in sensitive.WrapErr where it enters")
}

// isClean reports whether x holds no foreign error: the walk over what the package gives its values (given.Walk)
// reaches no value the rule does not trust. The walk follows what follow names, and judges the rest by leaf.
func (e *errs) isClean(x ast.Expr) bool { return e.walk.FindUntrusted(x) == nil }

// follow names what the walk follows x through: what an error is made of, or nothing for one that holds no foreign
// error. A conversion and append are made of their operands, a call of a function value of the function, an error
// sensitive.WrapErr, errors.New of a constant, or the content path's own function makes of nothing, errors.Unwrap of
// what it unwraps, and errors.Join, fmt.Errorf and another package's error literal of their errors when they are
// given nothing else but constants, numbers and bools (made); another literal is made of its elements that may hold
// an error, a map's keys too, and a function literal of nothing (its returns are checked in turn). A dereference, an
// index, a slice, a type assertion and a unary operand are made of what they read from, and so is another content-path
// package's field: that package's code, or a write here into what it is read from, set it. Anything else is the
// walk's: a variable, the package's field, a call of recover or another package's function, which leaf judges.
func (e *errs) follow(x ast.Expr) ([]ast.Expr, bool) {
	switch x := x.(type) {
	case *ast.SelectorExpr:
		if sel := e.pass.TypesInfo.Selections[x]; sel != nil && sel.Kind() == types.FieldVal &&
			sel.Obj().Pkg() != e.pass.Pkg && isMine(sel.Obj()) {
			return []ast.Expr{x.X}, true
		}
	case *ast.CallExpr:
		return e.listMade(x)
	case *ast.CompositeLit:
		return e.listElements(x)
	case *ast.FuncLit:
		return nil, true
	case *ast.UnaryExpr:
		return []ast.Expr{x.X}, true
	case *ast.StarExpr:
		return []ast.Expr{x.X}, true
	case *ast.IndexExpr:
		return []ast.Expr{x.X}, true
	case *ast.SliceExpr:
		return []ast.Expr{x.X}, true
	case *ast.TypeAssertExpr:
		return []ast.Expr{x.X}, true
	}
	return nil, false
}

// listMade names what call's result is made of, for follow.
func (e *errs) listMade(call *ast.CallExpr) ([]ast.Expr, bool) {
	info := e.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return call.Args, true
	}
	if b, ok := info.Uses[names.FindIdent(call.Fun)].(*types.Builtin); ok {
		switch b.Name() {
		case "append":
			return call.Args, true
		case "recover": // a panic's value may be a foreign error
			return nil, false
		}
		return nil, true
	}
	if operands, ok := given.ListCallOperands(info, call); ok {
		return e.listQuoted(operands)
	}
	fn := typeutil.StaticCallee(info, call)
	switch names.FormatFull(fn) {
	case "":
		return []ast.Expr{call.Fun}, true
	case scope.Sensitive + ".WrapErr":
		return nil, true
	case "errors.New":
		return nil, info.Types[call.Args[0]].Value != nil
	case "errors.Unwrap":
		return call.Args, true
	}
	return nil, isMine(fn)
}

// listElements names what lit is made of, for follow.
func (e *errs) listElements(lit *ast.CompositeLit) ([]ast.Expr, bool) {
	t := e.pass.TypesInfo.TypeOf(lit)
	_, isMap := t.Underlying().(*types.Map)
	var all []ast.Expr
	for _, elt := range lit.Elts {
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			if isMap {
				all = append(all, kv.Key)
			}
			elt = kv.Value
		}
		all = append(all, elt)
	}
	if named, ok := types.Unalias(t).(*types.Named); ok && !isMine(named.Obj()) && e.holdsError(t) {
		return e.listQuoted(all) // another package's error may quote what it is given
	}
	var held []ast.Expr
	for _, x := range all {
		if e.holdsError(e.pass.TypesInfo.TypeOf(x)) {
			held = append(held, x)
		}
	}
	return held, true
}

// listQuoted names the errors among what an error made outside the content path is given, which may quote any text: a
// constant, a number (names.IsNumber: a byte or a rune is text) and a bool hold nothing, and anything else leaves the
// error to the walk, which trusts it not.
func (e *errs) listQuoted(operands []ast.Expr) ([]ast.Expr, bool) {
	var found []ast.Expr
	for _, x := range operands {
		tv := e.pass.TypesInfo.Types[x]
		switch {
		case tv.Value != nil || names.IsBoolean(tv.Type) || names.IsNumber(tv.Type):
		case e.holdsError(tv.Type):
			found = append(found, x)
		default:
			return nil, false
		}
	}
	return found, true
}

// isLeaf says the walk may trust x, a value it does not follow: a constant; the content path's function or package
// variable; and the content path's method that is no interface's. Anything else, such as another package's call,
// field or recover's result, may hold a foreign error.
func (e *errs) isLeaf(x ast.Expr) bool {
	info := e.pass.TypesInfo
	if info.Types[x].Value != nil {
		return true
	}
	switch x := x.(type) {
	case *ast.Ident:
		return isTrusted(info.Uses[x])
	case *ast.SelectorExpr:
		sel, ok := info.Selections[x]
		switch {
		case !ok:
			return isTrusted(info.Uses[x.Sel])
		case sel.Kind() == types.MethodVal || sel.Kind() == types.MethodExpr:
			return !isAbstract(sel) && isMine(sel.Obj())
		}
	}
	return false
}
