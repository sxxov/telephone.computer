package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Which values the error rule (errs.go) says hold no error made outside the content path.

// mine says obj is declared on the content path.
func mine(obj types.Object) bool {
	return obj != nil && obj.Pkg() != nil && scope.Under(obj.Pkg().Path(), scope.ContentPath...)
}

// holdsError says a value of type t may hold an error: an error, a type that implements error, an interface that
// may hold one (error, any, or one with an Error method), a tuple, pointer, slice, array, map or channel of one, or a
// struct of the content path's with such a field. Another package's struct is not looked into.
func (e *errs) holdsError(t types.Type) bool { return holdsError(t, map[types.Type]bool{}) }

func holdsError(t types.Type, seen map[types.Type]bool) bool {
	if t == nil || seen[t] {
		return false
	}
	seen[t] = true
	if tuple, ok := t.(*types.Tuple); ok {
		for v := range tuple.Variables() {
			if holdsError(v.Type(), seen) {
				return true
			}
		}
		return false
	}
	if types.Implements(t, errorFace) || types.Implements(types.NewPointer(t), errorFace) {
		return true
	}
	switch u := types.Unalias(t).(type) {
	case *types.Pointer:
		return holdsError(u.Elem(), seen)
	case *types.Slice:
		return holdsError(u.Elem(), seen)
	case *types.Array:
		return holdsError(u.Elem(), seen)
	case *types.Chan:
		return holdsError(u.Elem(), seen)
	case *types.Map:
		return holdsError(u.Key(), seen) || holdsError(u.Elem(), seen)
	case *types.Named:
		if !mine(u.Obj()) {
			_, face := u.Underlying().(*types.Interface)
			return face && u.Underlying().(*types.Interface).Empty()
		}
	}
	switch u := t.Underlying().(type) {
	case *types.Interface:
		return u.Empty()
	case *types.Struct:
		for field := range u.Fields() {
			if holdsError(field.Type(), seen) {
				return true
			}
		}
	}
	return false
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
		sel, ok := info.Selections[x]
		switch {
		case !ok:
			return e.cleanObj(info.Uses[x.Sel])
		case sel.Kind() == types.FieldVal:
			return e.cleanField(sel.Obj().(*types.Var).Origin())
		}
		return !abstract(sel) && mine(sel.Obj())
	case *ast.CallExpr:
		return e.cleanCall(x)
	case *ast.CompositeLit:
		return e.cleanLiteral(x)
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

// abstract says sel names an interface's method, whose implementation may be anyone's.
func abstract(sel *types.Selection) bool {
	_, face := sel.Recv().Underlying().(*types.Interface)
	return face && (sel.Kind() == types.MethodVal || sel.Kind() == types.MethodExpr)
}

// cleanLiteral says a literal holds no foreign error: its elements that may hold one are clean, and another package's
// error is given only constants, numbers and bools besides.
func (e *errs) cleanLiteral(lit *ast.CompositeLit) bool {
	t := e.pass.TypesInfo.TypeOf(lit)
	named, _ := types.Unalias(t).(*types.Named)
	foreignError := named != nil && !mine(named.Obj()) && e.holdsError(t)
	for _, elt := range lit.Elts {
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			if _, isMap := t.Underlying().(*types.Map); isMap && !e.clean(kv.Key) && e.holdsError(e.typeOf(kv.Key)) {
				return false
			}
			elt = kv.Value
		}
		switch {
		case foreignError && !e.cleanArgs([]ast.Expr{elt}):
			return false
		case e.holdsError(e.typeOf(elt)) && !e.clean(elt):
			return false
		}
	}
	return true
}

func (e *errs) typeOf(x ast.Expr) types.Type { return e.pass.TypesInfo.TypeOf(x) }

func (e *errs) cleanObj(obj types.Object) bool {
	switch obj := obj.(type) {
	case *types.Nil, *types.Const:
		return true
	case *types.Func:
		return mine(obj)
	case *types.Var:
		if obj.IsField() {
			return e.cleanField(obj.Origin())
		}
		if obj.Pkg() != nil && obj.Parent() == obj.Pkg().Scope() {
			return mine(obj)
		}
		return e.cleanVar(obj)
	}
	return false
}

// cleanField says every assignment and literal that sets a field of the package is clean. Another content-path
// package's field is that package's to check, and another package's is foreign.
func (e *errs) cleanField(field *types.Var) bool {
	if field.Pkg() != e.pass.Pkg {
		return mine(field)
	}
	return e.cleanAll(field, e.fields[field])
}

// cleanVar says every assignment of a local variable is clean, and for a parameter every argument too.
func (e *errs) cleanVar(v *types.Var) bool {
	if clean, ok := e.decided[v]; ok {
		return clean
	}
	if p, ok := e.params[v]; ok && !e.visiting[v] {
		e.visiting[v] = true
		clean := e.cleanParam(p)
		delete(e.visiting, v)
		if !clean {
			return false
		}
	}
	return e.cleanAll(v, e.sources[v])
}

// cleanAll says each of v's sources is clean. A variable being decided counts as clean, and one decided outside any
// cycle is remembered.
func (e *errs) cleanAll(v *types.Var, sources []ast.Expr) bool {
	if e.visiting[v] {
		return true
	}
	outermost := len(e.visiting) == 0
	e.visiting[v] = true
	defer delete(e.visiting, v)
	for _, src := range sources {
		if !e.clean(src) {
			if outermost {
				e.decided[v] = false
			}
			return false
		}
	}
	if outermost {
		e.decided[v] = true
	}
	return true
}

func (e *errs) cleanParam(p param) bool {
	if e.open(p.fn) {
		return false
	}
	for _, call := range e.calls[p.fn] {
		for _, arg := range args(call, p) {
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
	if b, ok := info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok {
		switch b.Name() {
		case "append":
			for _, arg := range call.Args {
				if !e.clean(arg) {
					return false
				}
			}
		case "recover": // a panic's value may be a foreign error
			return false
		}
		return true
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
	case "errors.Unwrap":
		return e.clean(call.Args[0])
	}
	return mine(fn)
}

// cleanArgs says each argument is a constant, a number, a bool or a clean error: an error made outside the content
// path may quote any text it is given.
func (e *errs) cleanArgs(args []ast.Expr) bool {
	for _, arg := range args {
		tv := e.pass.TypesInfo.Types[arg]
		basic, ok := tv.Type.Underlying().(*types.Basic)
		number := ok && basic.Info()&(types.IsNumeric|types.IsBoolean) != 0
		if tv.Value == nil && !number && (!e.holdsError(tv.Type) || !e.clean(arg)) {
			return false
		}
	}
	return true
}
