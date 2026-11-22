package sensitive

import (
	"go/ast"
	"go/types"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/scope"
)

// What the flow rule's walks (reveal.go) say the package's struct fields hold, settled before the rule checks.

// field is what the walk finds the package gives field, or whole, what it gives it whole, each leaf judged by what the
// fields settled so far hold (settle).
func (f *revealWalk) field(field *types.Var, whole bool) mark {
	walk := f.walk
	if whole {
		walk = f.whole
	}
	var m mark
	walk.LeavesOf(field, func(leaf ast.Expr, result int, hidden bool) { m |= f.judged(leaf, result, hidden, whole) })
	return m
}

// typed is what any value of type t holds: what the package's fields of the structs t holds (scope.Elements) hold
// (byField), through named types; and on the content path, an http.Response what its Body does.
func (f *revealWalk) typed(t types.Type) mark {
	m := f.deciding(heldKey{t, false}, func() mark { return f.typedIn(t, map[types.Type]bool{}) })
	if f.kind == answered && typeName(t)+".Body" == answerBody {
		m |= answered
	}
	return m
}

func (f *revealWalk) typedIn(t types.Type, seen map[types.Type]bool) mark {
	var m mark
	if tuple, ok := t.(*types.Tuple); ok {
		for v := range tuple.Variables() {
			m |= f.typedIn(v.Type(), seen)
		}
		return m
	}
	for _, held := range scope.Elements(t) {
		if seen[held] {
			continue
		}
		seen[held] = true
		switch u := held.(type) {
		case *types.Named:
			m |= f.typedIn(u.Underlying(), seen)
		case *types.Struct:
			for field := range u.Fields() {
				m |= f.byField[field.Origin()]
				m |= f.typedIn(field.Type(), seen)
			}
		}
	}
	return m
}

// settle decides what each of the package's struct fields holds (byField), which typed and judged read: what the
// package gives it, and what a decoder writes into a value that holds it (given.Destination) where it may hold text;
// and what it is given whole (wholeField); and every value of the package's files (deciding), until none holds more.
func (f *revealWalk) settle() {
	info := f.pass.TypesInfo
	var fields []*types.Var
	for _, obj := range info.Defs {
		if v, ok := obj.(*types.Var); ok && v.IsField() && v.Pkg() == f.pass.Pkg {
			fields = append(fields, v.Origin())
		}
	}
	var into []*ast.CallExpr
	for _, file := range f.known.Files() {
		ast.Inspect(file, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok {
				if i, ok := given.Destination(info, call); ok && i < len(call.Args) {
					into = append(into, call)
				}
			}
			return true
		})
	}
	for changed := true; changed; {
		f.rounds++
		f.grew = false
		for _, file := range f.known.Files() {
			ast.Inspect(file, func(node ast.Node) bool {
				if x, ok := node.(ast.Expr); ok {
					f.walked(x)
				}
				return true
			})
		}
		changed = f.grew
		held, whole := map[*types.Var]mark{}, map[*types.Var]mark{}
		for _, v := range fields {
			held[v] |= f.field(v, false)
			whole[v] |= f.field(v, true)
		}
		for _, call := range into {
			i, _ := given.Destination(info, call)
			if t := info.TypeOf(call.Args[i]); text(t, map[types.Type]bool{}) {
				f.fillField(t, f.handed(call, i), held, map[types.Type]bool{})
			}
		}
		for v, m := range held {
			if f.byField[v]|m != f.byField[v] {
				f.byField[v] |= m
				changed = true
			}
		}
		for v, m := range whole {
			if f.wholeField[v]|m != f.wholeField[v] {
				f.wholeField[v] |= m
				changed = true
			}
		}
	}
}

// handed is what a call's arguments but the one at skip, and its receiver, hold.
func (f *revealWalk) handed(call *ast.CallExpr, skip int) mark {
	var m mark
	for i, arg := range call.Args {
		if i != skip {
			m |= f.walked(arg)
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
		if s := f.pass.TypesInfo.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			m |= f.walked(sel.X)
		}
	}
	return m
}

// fillField gives m to the package's struct fields that a value of type t holds and that may hold text: in what
// scope.Elements finds of t, through named types.
func (f *revealWalk) fillField(t types.Type, m mark, held map[*types.Var]mark, seen map[types.Type]bool) {
	if m == 0 {
		return
	}
	for _, in := range scope.Elements(t) {
		if seen[in] {
			continue
		}
		seen[in] = true
		switch u := in.(type) {
		case *types.Named:
			f.fillField(u.Underlying(), m, held, seen)
		case *types.Struct:
			for field := range u.Fields() {
				if field.Pkg() == f.pass.Pkg && text(field.Type(), map[types.Type]bool{}) {
					held[field.Origin()] |= m
				}
				f.fillField(field.Type(), m, held, seen)
			}
		}
	}
}
