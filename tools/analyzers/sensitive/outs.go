package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
)

// What the package's functions write through their parameters and receivers, which writtenOut reports at a call
// whose arguments do not stay (flowcheck.go).

// out is what the package writes into what v, a parameter or a receiver, refers to (outs).
func (f *flow) out(v *types.Var) mark { return f.outs[v] }

// settleOuts decides what the package writes into what each parameter and receiver refers to, which its callers'
// arguments then hold: what given's index shows written into it (given.Index.Written), which holds what is written
// through the parameters it is handed to, and what each method called on it writes through its receiver, until none
// holds more. A write into a value that refers to nothing changes the callee's copy alone.
func (f *flow) settleOuts() {
	f.outs = map[*types.Var]mark{}
	var vars []*types.Var
	for v := range f.params {
		vars = append(vars, v)
	}
	for v := range f.receivers {
		vars = append(vars, v)
	}
	for _, v := range vars {
		if refers(v.Type(), map[types.Type]bool{}) {
			for _, w := range f.known.Written(v) {
				f.outs[v] |= f.walked(w)
			}
		}
	}
	type handing struct{ from, to *types.Var } // a method called on from writes through its receiver, to
	var hands []handing
	for _, file := range f.files {
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, _ := ast.Unparen(call.Fun).(*ast.SelectorExpr)
			fn := typeutil.StaticCallee(f.pass.TypesInfo, call)
			if sel == nil || fn == nil || fn.Pkg() != f.pass.Pkg || f.pass.TypesInfo.Selections[sel] == nil ||
				f.pass.TypesInfo.Selections[sel].Kind() != types.MethodVal {
				return true
			}
			if v := root(f.pass.TypesInfo, sel.X); v != nil && fn.Origin().Signature().Recv() != nil &&
				refers(v.Type(), map[types.Type]bool{}) {
				hands = append(hands, handing{v, fn.Origin().Signature().Recv()})
			}
			return true
		})
	}
	for changed := true; changed; {
		changed = false
		for _, h := range hands {
			if f.outs[h.from]|f.outs[h.to] != f.outs[h.from] {
				f.outs[h.from] |= f.outs[h.to]
				changed = true
			}
		}
	}
}

// refers says a value of type t refers to what a write through it changes: it is a reference (given.Reference), an
// interface, or a struct or an array that holds one.
func refers(t types.Type, seen map[types.Type]bool) bool {
	if seen[t] {
		return false
	}
	seen[t] = true
	switch u := t.Underlying().(type) {
	case *types.Interface:
		return true
	case *types.Struct:
		for field := range u.Fields() {
			if refers(field.Type(), seen) {
				return true
			}
		}
		return false
	case *types.Array:
		return refers(u.Elem(), seen)
	}
	return given.Reference(t)
}
