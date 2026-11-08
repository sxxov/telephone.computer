package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Which values the error rule (errs.go) says hold no error made outside the content path.

// mine says obj is declared on the content path.
func mine(obj types.Object) bool {
	return obj != nil && obj.Pkg() != nil && scope.Under(obj.Pkg().Path(), scope.ContentPath...)
}

// holdsError says a value of type t may hold an error: an error, a type that implements error, an interface that
// may hold one (error, any, or one with an Error method), a tuple or what scope.Elements finds of one, or a struct
// with such a field, through the content path's named types. Another package's struct is not looked into.
func (e *errs) holdsError(t types.Type) bool { return holdsError(t, map[types.Type]bool{}) }

func holdsError(t types.Type, seen map[types.Type]bool) bool {
	if tuple, ok := t.(*types.Tuple); ok {
		for v := range tuple.Variables() {
			if holdsError(v.Type(), seen) {
				return true
			}
		}
		return false
	}
	for _, held := range scope.Elements(t) {
		if seen[held] {
			continue
		}
		seen[held] = true
		if types.Implements(held, errorFace) || types.Implements(types.NewPointer(held), errorFace) {
			return true
		}
		switch u := held.(type) {
		case *types.Named:
			face, ok := u.Underlying().(*types.Interface)
			if mine(u.Obj()) && holdsError(u.Underlying(), seen) || !mine(u.Obj()) && ok && face.Empty() {
				return true
			}
		case *types.TypeParam:
			if holdsError(u.Underlying(), seen) {
				return true
			}
		case *types.Interface:
			if u.Empty() {
				return true
			}
		case *types.Struct:
			for field := range u.Fields() {
				if holdsError(field.Type(), seen) {
					return true
				}
			}
		}
	}
	return false
}

// clean says x holds no foreign error: the walk over what the package gives its values (given.Walk) reaches no
// value the rule does not trust. The walk follows what follow names, and judges the rest by leaf.
func (e *errs) clean(x ast.Expr) bool { return e.walk.Untrusted(x) == nil }

// follow names what the walk follows x through: what an error is made of, or nothing for one that holds no foreign
// error. A conversion and append are made of their operands, a call of a function value of the function, an error
// sensitive.NewErr, errors.New of a constant, or the content path's own function makes of nothing, errors.Unwrap of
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
			sel.Obj().Pkg() != e.pass.Pkg && mine(sel.Obj()) {
			return []ast.Expr{x.X}, true
		}
	case *ast.CallExpr:
		return e.made(x)
	case *ast.CompositeLit:
		return e.elements(x)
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

// made names what call's result is made of, for follow.
func (e *errs) made(call *ast.CallExpr) ([]ast.Expr, bool) {
	info := e.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return call.Args, true
	}
	if b, ok := info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok {
		switch b.Name() {
		case "append":
			return call.Args, true
		case "recover": // a panic's value may be a foreign error
			return nil, false
		}
		return nil, true
	}
	if operands, ok := given.Operands(info, call); ok {
		return e.quoted(operands)
	}
	fn := typeutil.StaticCallee(info, call)
	switch names.Full(fn) {
	case "":
		return []ast.Expr{call.Fun}, true
	case scope.Sensitive + ".NewErr":
		return nil, true
	case "errors.New":
		return nil, info.Types[call.Args[0]].Value != nil
	case "errors.Unwrap":
		return call.Args, true
	}
	return nil, mine(fn)
}

// elements names what lit is made of, for follow.
func (e *errs) elements(lit *ast.CompositeLit) ([]ast.Expr, bool) {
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
	if named, ok := types.Unalias(t).(*types.Named); ok && !mine(named.Obj()) && e.holdsError(t) {
		return e.quoted(all) // another package's error may quote what it is given
	}
	var held []ast.Expr
	for _, x := range all {
		if e.holdsError(e.pass.TypesInfo.TypeOf(x)) {
			held = append(held, x)
		}
	}
	return held, true
}

// quoted names the errors among what an error made outside the content path is given, which may quote any text: a
// constant, a number (names.Number: a byte or a rune is text) and a bool hold nothing, and anything else leaves the
// error to the walk, which trusts it not.
func (e *errs) quoted(operands []ast.Expr) ([]ast.Expr, bool) {
	var found []ast.Expr
	for _, x := range operands {
		tv := e.pass.TypesInfo.Types[x]
		switch {
		case tv.Value != nil || names.Boolean(tv.Type) || names.Number(tv.Type):
		case e.holdsError(tv.Type):
			found = append(found, x)
		default:
			return nil, false
		}
	}
	return found, true
}

// leaf says the walk may trust x, a value it does not follow: a constant; the content path's function or package
// variable; and the content path's method that is no interface's. Anything else, such as another package's call,
// field or recover's result, may hold a foreign error.
func (e *errs) leaf(x ast.Expr) bool {
	info := e.pass.TypesInfo
	if info.Types[x].Value != nil {
		return true
	}
	switch x := x.(type) {
	case *ast.Ident:
		return trusted(info.Uses[x])
	case *ast.SelectorExpr:
		sel, ok := info.Selections[x]
		switch {
		case !ok:
			return trusted(info.Uses[x.Sel])
		case sel.Kind() == types.MethodVal || sel.Kind() == types.MethodExpr:
			return !abstract(sel) && mine(sel.Obj())
		}
	}
	return false
}

// trusted says obj, a function or a package variable the walk does not follow, is the content path's.
func trusted(obj types.Object) bool {
	switch obj.(type) {
	case *types.Func, *types.Var:
		return mine(obj)
	}
	return false
}

// abstract says sel names an interface's method, whose implementation may be anyone's.
func abstract(sel *types.Selection) bool {
	_, face := sel.Recv().Underlying().(*types.Interface)
	return face && (sel.Kind() == types.MethodVal || sel.Kind() == types.MethodExpr)
}
