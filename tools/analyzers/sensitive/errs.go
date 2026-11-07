package sensitive

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// The content path's errors (RFC §7.4, T7), in server/ingest and server/llm outside tests. An error made outside them
// may print what it was given, so the rule reports a return of a value that holds an error (holdsError: an error, a
// type that implements error, an interface that may be one, or a content-path struct with such a field) that may
// have been made elsewhere, unless sensitive.NewErr wraps it: what another package's function or method returns, what
// any interface's method returns (the content path's own interfaces' too, whose implementations may be anyone's), what
// recover returns, a package variable of another package, a parameter of a function literal or of a function whose
// callers are unknown (exported, or used other than called), errors.New of anything but a constant, and errors.Join,
// fmt.Errorf or another package's error literal given anything but constants, numbers, bools and clean errors. A
// function whose callers are unknown that hands them such an error through a parameter is reported where it writes it.
// A function literal handed to another package returns to that package's code, so its returns are not reported.
//
// It follows local variables by every assignment, send (on a channel), errors.As target and type-switch binding;
// the parameters of functions the package only calls, through their calls, and what such a function writes through a
// parameter (a pointer, a slice, a map, a channel) back to its callers' arguments; and the package's struct fields by
// every assignment and literal that sets them, so a field is clean only when each is. The content path's own
// functions count as clean, since their own returns are checked in turn. The flow rule (flow.go) asks it which errors
// are foreign, and reports them wherever else they go.

// errs checks one content-path package's returns.
type errs struct {
	*index
	// sources are what each local variable, or what it refers to, is assigned; fields, each of the package's struct
	// fields; outs, what each parameter's function writes through it.
	sources map[*types.Var][]ast.Expr
	fields  map[*types.Var][]ast.Expr
	outs    map[*types.Var][]ast.Expr
	// handed are the function literals handed to another package.
	handed map[*ast.FuncLit]bool
	// visiting holds the variables and fields being decided, which count as clean: a cycle adds no foreign source.
	visiting map[*types.Var]bool
	// decided are the variables decided outside any cycle, and whether each is clean.
	decided map[*types.Var]bool
}

var errorType = types.Universe.Lookup("error").Type()

// errorFace is error's interface, for implements.
var errorFace = errorType.Underlying().(*types.Interface)

// checkErrors reports each return, outside tests, of an error that may be foreign, and returns the rule for the flow
// rule to ask.
func checkErrors(x *index) *errs {
	e := &errs{
		index: x, sources: map[*types.Var][]ast.Expr{}, fields: map[*types.Var][]ast.Expr{},
		outs: map[*types.Var][]ast.Expr{}, handed: map[*ast.FuncLit]bool{}, visiting: map[*types.Var]bool{},
		decided: map[*types.Var]bool{},
	}
	for _, file := range x.files {
		e.record(file)
	}
	e.handBack()
	for _, file := range x.files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.FuncDecl:
				if fn, ok := x.pass.TypesInfo.Defs[node.Name].(*types.Func); ok && node.Body != nil {
					e.returns(fn.Signature(), node.Body)
					if x.open(fn) {
						e.handsBack(node.Type.Params)
					}
				}
			case *ast.FuncLit:
				if sig, ok := x.pass.TypesInfo.TypeOf(node).(*types.Signature); ok && !e.handed[node] {
					e.returns(sig, node.Body)
				}
			}
			return true
		})
	}
	return e
}

// record records file's assignments, sends, errors.As targets and type-switch bindings, and the function literals it
// hands to another package.
func (e *errs) record(file *ast.File) {
	info := e.pass.TypesInfo
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			for i, lhs := range node.Lhs {
				rhs := node.Rhs[min(i, len(node.Rhs)-1)]
				e.assign(lhs, rhs)
				if field, ok := ast.Unparen(lhs).(*ast.SelectorExpr); ok && !mine(info.ObjectOf(field.Sel)) {
					e.hand(rhs)
				}
			}
		case *ast.CompositeLit:
			e.literal(node)
		case *ast.ValueSpec:
			for i, name := range node.Names {
				if len(node.Values) > 0 {
					e.assign(name, node.Values[min(i, len(node.Values)-1)])
				}
			}
		case *ast.RangeStmt:
			switch _, channel := info.TypeOf(node.X).Underlying().(*types.Chan); {
			case channel && node.Key != nil:
				e.assign(node.Key, node.X)
			case node.Value != nil:
				e.assign(node.Value, node.X)
			}
		case *ast.SendStmt:
			e.through(node.Chan, node.Value)
		case *ast.TypeSwitchStmt:
			if assign, ok := node.Assign.(*ast.AssignStmt); ok {
				switched := assign.Rhs[0].(*ast.TypeAssertExpr).X
				for _, clause := range node.Body.List {
					if v, ok := info.Implicits[clause].(*types.Var); ok {
						e.sources[v] = append(e.sources[v], switched)
					}
				}
			}
		case *ast.CallExpr:
			fn := typeutil.StaticCallee(info, node)
			if fn != nil && fn.FullName() == "errors.As" && len(node.Args) == 2 {
				e.through(node.Args[1], node.Args[0])
			}
			if fn != nil && !mine(fn) {
				for _, arg := range node.Args {
					e.hand(arg)
				}
			}
		}
		return true
	})
}

// literal records a struct literal's elements as its fields' sources, and hands another package's struct its function
// literals.
func (e *errs) literal(lit *ast.CompositeLit) {
	t := e.pass.TypesInfo.TypeOf(lit)
	st, ok := t.Underlying().(*types.Struct)
	if !ok {
		return
	}
	named, _ := types.Unalias(t).(*types.Named)
	for i, elt := range lit.Elts {
		field, value := st.Field(min(i, st.NumFields()-1)), elt
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			field, _ = e.pass.TypesInfo.ObjectOf(names.Ident(kv.Key)).(*types.Var)
			value = kv.Value
		}
		if field != nil {
			e.fields[field.Origin()] = append(e.fields[field.Origin()], value)
		}
		if named != nil && !mine(named.Obj()) {
			e.hand(value)
		}
	}
}

// hand records x when it is a function literal handed to another package: what it returns goes to that package's
// code, whose results are foreign where the content path receives them.
func (e *errs) hand(x ast.Expr) {
	if lit, ok := ast.Unparen(x).(*ast.FuncLit); ok {
		e.handed[lit] = true
	}
}

// assign records rhs as what lhs holds: a variable, a field, or what a pointer, slice or map lhs indexes or
// dereferences refers to.
func (e *errs) assign(lhs, rhs ast.Expr) {
	switch lhs := ast.Unparen(lhs).(type) {
	case *ast.Ident:
		if v, ok := e.pass.TypesInfo.ObjectOf(lhs).(*types.Var); ok {
			e.sources[v] = append(e.sources[v], rhs)
		}
	case *ast.SelectorExpr:
		if sel := e.pass.TypesInfo.Selections[lhs]; sel != nil && sel.Kind() == types.FieldVal {
			field := sel.Obj().(*types.Var).Origin()
			e.fields[field] = append(e.fields[field], rhs)
		}
	case *ast.IndexExpr:
		e.through(lhs.X, rhs)
	case *ast.StarExpr:
		e.through(lhs.X, rhs)
	}
}

// through records rhs written through x, into what x refers to: a variable's, and its function's caller's when the
// variable is a parameter.
func (e *errs) through(x, rhs ast.Expr) {
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		e.assign(x, rhs)
		if v, ok := e.pass.TypesInfo.ObjectOf(x).(*types.Var); ok {
			if _, ok := e.params[v]; ok {
				e.outs[v] = append(e.outs[v], rhs)
			}
		}
	case *ast.UnaryExpr:
		if x.Op == token.AND {
			e.assign(x.X, rhs)
		}
	case *ast.IndexExpr:
		e.through(x.X, rhs)
	case *ast.SliceExpr:
		e.through(x.X, rhs)
	case *ast.StarExpr:
		e.through(x.X, rhs)
	case *ast.SelectorExpr:
		e.assign(x, rhs)
	}
}

// handBack hands what each unexported function writes through a parameter to each of its calls' arguments, until no
// call adds one: a function may write through a parameter what its callee wrote.
func (e *errs) handBack() {
	done := map[[2]ast.Expr]bool{}
	for added := true; added; {
		added = false
		for v, p := range e.params {
			if p.fn == nil || e.open(p.fn) {
				continue
			}
			for _, call := range e.calls[p.fn] {
				for _, arg := range args(call, p) {
					for _, rhs := range e.outs[v] {
						if !done[[2]ast.Expr{arg, rhs}] {
							done[[2]ast.Expr{arg, rhs}] = true
							e.through(arg, rhs)
							added = true
						}
					}
				}
			}
		}
	}
}

// handsBack reports what an open function writes through its parameters, which reaches callers the rule cannot see.
func (e *errs) handsBack(params *ast.FieldList) {
	for _, field := range params.List {
		for _, name := range field.Names {
			v, _ := e.pass.TypesInfo.Defs[name].(*types.Var)
			for _, rhs := range e.outs[v] {
				if e.holdsError(e.pass.TypesInfo.TypeOf(rhs)) && !e.clean(rhs) {
					e.pass.Reportf(rhs.Pos(), "hands its caller, through a parameter, an error made outside "+
						"server/ingest and server/llm, whose text may hold what it was given: wrap it in "+
						"sensitive.NewErr where it enters")
				}
			}
		}
	}
}

// returns reports each return in body, outside its function literals, of an error that may be foreign.
func (e *errs) returns(sig *types.Signature, body *ast.BlockStmt) {
	results := sig.Results()
	ast.Inspect(body, func(node ast.Node) bool {
		ret, ok := node.(*ast.ReturnStmt)
		switch {
		case !ok:
			_, lit := node.(*ast.FuncLit)
			return !lit
		case len(ret.Results) == results.Len():
			for i, x := range ret.Results {
				if e.holdsError(results.At(i).Type()) && !e.clean(x) {
					e.report(x)
				}
			}
		case len(ret.Results) == 0:
			for v := range results.Variables() {
				if e.holdsError(v.Type()) && !e.cleanVar(v) {
					e.report(ret)
				}
			}
		case len(ret.Results) == 1 && e.holdsError(results) && !e.clean(ret.Results[0]):
			e.report(ret)
		}
		return true
	})
}

func (e *errs) report(at ast.Node) {
	e.pass.Reportf(at.Pos(), "returns an error made outside server/ingest and server/llm, whose text may hold what it "+
		"was given: wrap it in sensitive.NewErr where it enters")
}
