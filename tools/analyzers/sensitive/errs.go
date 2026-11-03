package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// The content path's errors (RFC §7.4, T7). An error made outside server/ingest and server/llm may print what it was
// given: a provider's answer, a decoder's input, a caller's content. So no such error leaves the two packages as it
// is: each function of theirs returns only clean errors, and a foreign one is wrapped in sensitive.NewErr, which
// prints [redacted] and keeps errors.Is and errors.As.
//
// An error is clean when it is nil or a constant; what sensitive.NewErr returns; errors.New of a constant;
// errors.Join, fmt.Errorf or append of clean errors, constants and numbers; a value or field of a type the content
// path declares; a function literal (its own returns are checked); what a function or method the content path
// declares returns; a package variable the content path declares; a local variable whose every assignment is clean;
// or a parameter of an unexported function that is only ever called, each call passing a clean argument. Anything
// else is foreign: what another package's function or method returns, an interface's method such as ctx.Err or
// Close, a parameter of an exported function or method or of a function literal.

// errs checks one content-path package's returns.
type errs struct {
	pass *analysis.Pass
	// sources are what each local variable, or an element of it, is assigned.
	sources map[*types.Var][]ast.Expr
	// params are each declared parameter's function and index; a function literal's have no function.
	params map[*types.Var]param
	// calls are each static call of a function of the package; values, the functions used other than called.
	calls  map[*types.Func][]*ast.CallExpr
	values map[*types.Func]bool
	// handed are the function literals handed to another package.
	handed map[*ast.FuncLit]bool
	// visiting holds the variables being decided, which count as clean: a cycle adds no foreign source.
	visiting map[*types.Var]bool
}

type param struct {
	fn       *types.Func
	index    int
	variadic bool
	exported bool
}

var errorType = types.Universe.Lookup("error").Type()

// checkErrors reports each return, outside tests, of an error that may be foreign.
func checkErrors(pass *analysis.Pass) {
	e := &errs{
		pass: pass, sources: map[*types.Var][]ast.Expr{}, params: map[*types.Var]param{},
		calls: map[*types.Func][]*ast.CallExpr{}, values: map[*types.Func]bool{}, handed: map[*ast.FuncLit]bool{}, visiting: map[*types.Var]bool{},
	}
	var files []*ast.File
	called := map[*ast.Ident]bool{}
	for _, file := range pass.Files {
		if !scope.TestFile(pass, file) {
			files = append(files, file)
			e.index(file, called)
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool { // a test's calls pass nothing that leaves
			if call, ok := node.(*ast.CallExpr); ok {
				called[callee(call.Fun)] = true
			}
			return true
		})
	}
	for ident, obj := range pass.TypesInfo.Uses {
		if fn, ok := obj.(*types.Func); ok && fn.Pkg() == pass.Pkg && !called[ident] {
			e.values[fn] = true
		}
	}
	for _, file := range files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.FuncDecl:
				if fn, ok := pass.TypesInfo.Defs[node.Name].(*types.Func); ok && node.Body != nil {
					e.returns(fn.Signature(), node.Body)
				}
			case *ast.FuncLit:
				if sig, ok := pass.TypesInfo.TypeOf(node).(*types.Signature); ok && !e.handed[node] {
					e.returns(sig, node.Body)
				}
			}
			return true
		})
	}
}

// index records file's assignments, parameters and calls, and the identifiers its calls name their functions by.
func (e *errs) index(file *ast.File, called map[*ast.Ident]bool) {
	info := e.pass.TypesInfo
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			for i, lhs := range node.Lhs {
				e.assign(lhs, node.Rhs[min(i, len(node.Rhs)-1)])
				if field, ok := ast.Unparen(lhs).(*ast.SelectorExpr); ok && !mine(info.ObjectOf(field.Sel)) {
					e.hand(node.Rhs[min(i, len(node.Rhs)-1)])
				}
			}
		case *ast.CompositeLit:
			if named, ok := types.Unalias(info.TypeOf(node)).(*types.Named); ok && !mine(named.Obj()) {
				for _, elt := range node.Elts {
					if kv, ok := elt.(*ast.KeyValueExpr); ok {
						e.hand(kv.Value)
					}
				}
			}
		case *ast.ValueSpec:
			for i, name := range node.Names {
				if len(node.Values) > 0 {
					e.assign(name, node.Values[min(i, len(node.Values)-1)])
				}
			}
		case *ast.RangeStmt:
			if node.Value != nil {
				e.assign(node.Value, node.X)
			}
		case *ast.FuncDecl:
			fn, _ := info.Defs[node.Name].(*types.Func)
			e.declare(node.Type, fn, node.Name.IsExported())
		case *ast.FuncLit:
			e.declare(node.Type, nil, false)
		case *ast.CallExpr:
			fn := typeutil.StaticCallee(info, node)
			if fn != nil && fn.Pkg() == e.pass.Pkg {
				e.calls[fn] = append(e.calls[fn], node)
				called[callee(node.Fun)] = true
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

// callee is the identifier a call names its function by.
func callee(fun ast.Expr) *ast.Ident {
	switch fun := ast.Unparen(fun).(type) {
	case *ast.Ident:
		return fun
	case *ast.SelectorExpr:
		return fun.Sel
	case *ast.IndexExpr:
		return callee(fun.X)
	case *ast.IndexListExpr:
		return callee(fun.X)
	}
	return nil
}

// hand records x when it is a function literal handed to another package: what it returns goes to that package's
// code, whose results are foreign where the content path receives them.
func (e *errs) hand(x ast.Expr) {
	if lit, ok := ast.Unparen(x).(*ast.FuncLit); ok {
		e.handed[lit] = true
	}
}

func (e *errs) assign(lhs, rhs ast.Expr) {
	switch lhs := ast.Unparen(lhs).(type) {
	case *ast.Ident:
		if v, ok := e.pass.TypesInfo.ObjectOf(lhs).(*types.Var); ok {
			e.sources[v] = append(e.sources[v], rhs)
		}
	case *ast.IndexExpr:
		e.assign(lhs.X, rhs)
	}
}

func (e *errs) declare(ft *ast.FuncType, fn *types.Func, exported bool) {
	i := 0
	for _, field := range ft.Params.List {
		_, variadic := field.Type.(*ast.Ellipsis)
		for _, name := range field.Names {
			if v, ok := e.pass.TypesInfo.Defs[name].(*types.Var); ok {
				e.params[v] = param{fn: fn, index: i, variadic: variadic, exported: exported}
			}
			i++
		}
		if len(field.Names) == 0 {
			i++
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
				if types.Identical(results.At(i).Type(), errorType) && !e.clean(x) {
					e.report(x)
				}
			}
		case len(ret.Results) == 0:
			for i := range results.Len() {
				if types.Identical(results.At(i).Type(), errorType) && !e.cleanVar(results.At(i)) {
					e.report(ret)
				}
			}
		case len(ret.Results) == 1 && hasError(results) && !e.clean(ret.Results[0]):
			e.report(ret)
		}
		return true
	})
}

func hasError(results *types.Tuple) bool {
	for v := range results.Variables() {
		if types.Identical(v.Type(), errorType) {
			return true
		}
	}
	return false
}

func (e *errs) report(at ast.Node) {
	e.pass.Reportf(at.Pos(), "returns an error made outside server/ingest and server/llm, whose text may hold what it "+
		"was given: wrap it in sensitive.NewErr where it enters")
}

// mine says obj is declared on the content path.
func mine(obj types.Object) bool {
	return obj != nil && obj.Pkg() != nil && scope.Under(obj.Pkg().Path(), scope.ContentPath...)
}

// clean says x holds no foreign error.
func (e *errs) clean(x ast.Expr) bool {
	info := e.pass.TypesInfo
	if tv, ok := info.Types[x]; ok && (tv.IsNil() || tv.Value != nil) {
		return true
	}
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		return e.cleanObj(info.Uses[x])
	case *ast.SelectorExpr:
		if sel, ok := info.Selections[x]; ok {
			return mine(sel.Obj())
		}
		return e.cleanObj(info.Uses[x.Sel])
	case *ast.CallExpr:
		return e.cleanCall(x)
	case *ast.CompositeLit:
		if named, ok := types.Unalias(info.TypeOf(x)).(*types.Named); ok && mine(named.Obj()) {
			return true
		}
		for _, elt := range x.Elts {
			if kv, ok := elt.(*ast.KeyValueExpr); ok {
				elt = kv.Value
			}
			if !e.clean(elt) {
				return false
			}
		}
		return true
	case *ast.FuncLit:
		return true
	case *ast.UnaryExpr:
		return e.clean(x.X)
	case *ast.StarExpr:
		return e.clean(x.X)
	case *ast.IndexExpr:
		return e.clean(x.X)
	case *ast.SliceExpr:
		return e.clean(x.X)
	case *ast.TypeAssertExpr:
		return e.clean(x.X)
	}
	return false
}

func (e *errs) cleanObj(obj types.Object) bool {
	switch obj := obj.(type) {
	case *types.Nil, *types.Const:
		return true
	case *types.Func:
		return mine(obj)
	case *types.Var:
		if obj.IsField() || obj.Pkg() != nil && obj.Parent() == obj.Pkg().Scope() {
			return mine(obj)
		}
		return e.cleanVar(obj)
	}
	return false
}

// cleanVar says every assignment of a local variable is clean, or, for a parameter, every argument.
func (e *errs) cleanVar(v *types.Var) bool {
	if e.visiting[v] {
		return true
	}
	e.visiting[v] = true
	defer delete(e.visiting, v)
	if p, ok := e.params[v]; ok {
		return e.cleanParam(p)
	}
	for _, src := range e.sources[v] {
		if !e.clean(src) {
			return false
		}
	}
	return true
}

func (e *errs) cleanParam(p param) bool {
	if p.fn == nil || p.exported || e.values[p.fn] {
		return false
	}
	for _, call := range e.calls[p.fn] {
		var args []ast.Expr
		switch {
		case p.index >= len(call.Args): // a variadic parameter given nothing
		case p.variadic && !call.Ellipsis.IsValid():
			args = call.Args[p.index:]
		default:
			args = call.Args[p.index : p.index+1]
		}
		for _, arg := range args {
			if !e.clean(arg) {
				return false
			}
		}
	}
	return true
}

// cleanCall says what call returns holds no foreign error.
func (e *errs) cleanCall(call *ast.CallExpr) bool {
	info := e.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return e.clean(call.Args[0])
	}
	if b, ok := info.Uses[callee(call.Fun)].(*types.Builtin); ok {
		return b.Name() != "append" || e.cleanArgs(call.Args)
	}
	fn := typeutil.StaticCallee(info, call)
	if fn == nil {
		return e.clean(call.Fun)
	}
	switch fn.FullName() {
	case scope.Sensitive + ".NewErr":
		return true
	case "errors.New":
		return info.Types[call.Args[0]].Value != nil
	case "errors.Join", "fmt.Errorf":
		return e.cleanArgs(call.Args)
	}
	return mine(fn)
}

// cleanArgs says each argument is a constant, a number, a bool or a clean error.
func (e *errs) cleanArgs(args []ast.Expr) bool {
	for _, arg := range args {
		tv := e.pass.TypesInfo.Types[arg]
		basic, ok := tv.Type.Underlying().(*types.Basic)
		number := ok && basic.Info()&(types.IsNumeric|types.IsBoolean) != 0
		if tv.Value == nil && !number && !e.clean(arg) {
			return false
		}
	}
	return true
}
