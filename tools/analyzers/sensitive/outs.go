package sensitive

import (
	"go/ast"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
)

// What the package's functions write through their parameters and receivers, which writtenOut reports at a call
// whose arguments do not stay (flowcheck.go).

// out is what the package writes into what v, a parameter or a receiver, refers to (outs).
func (f *flow) out(v *types.Var) mark { return f.outs[v] }

// settleOuts decides what the package writes into what each parameter and receiver refers to, which its callers'
// arguments then hold: what given's index shows written into it (given.Index.Written), which holds what is written
// through the parameters it is handed to, and what each method called on it, or on a local copy of it (copies), writes
// through its receiver, until none holds more. A write into a value that refers to nothing changes the callee's copy alone.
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
				for _, copied := range f.copies(v) {
					hands = append(hands, handing{copied, fn.Origin().Signature().Recv()})
				}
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

// copies are v and what it refers to as well: each variable a local among them was given and aliases
// (given.Index.Aliased), transitively, as staysIn walks them, so that a write through a local copy of a parameter or a
// receiver goes to it too.
func (f *flow) copies(v *types.Var) []*types.Var {
	seen := map[*types.Var]bool{v: true}
	all := []*types.Var{v}
	for i := 0; i < len(all); i++ {
		u := all[i]
		if _, isParam := f.params[u]; isParam || f.receivers[u] != nil {
			continue // its callers' arguments are judged at each call (writtenOut)
		}
		for _, source := range f.known.Aliased(u) {
			if r := root(f.pass.TypesInfo, source); r != nil && !seen[r] {
				seen[r] = true
				all = append(all, r)
			}
		}
	}
	return all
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

// openArgument reports whether a call gives a revealed value to a parameter that may be given anything.
func (f *flow) openArgument(x ast.Expr, parent ast.Node) bool {
	call, ok := parent.(*ast.CallExpr)
	if !ok {
		return false
	}
	i := slices.Index(call.Args, x)
	if i < 0 {
		return false
	}
	fn := typeutil.StaticCallee(f.pass.TypesInfo, call)
	if f.encoder(fn) || f.sender(fn) {
		return false
	}
	if tuple, ok := f.pass.TypesInfo.TypeOf(x).(*types.Tuple); ok {
		for j := range tuple.Len() {
			if f.known.OpensArgument(call, j) && f.result(x, j) != 0 {
				return true
			}
		}
		return false
	}
	return f.known.OpensArgument(call, i)
}

// checkWrites reports revealed values that a local call writes through its arguments or receiver to where they
// do not stay: a package variable, or an exported function's parameter or receiver.
func (f *flow) checkWrites(call *ast.CallExpr) {
	fn := typeutil.StaticCallee(f.pass.TypesInfo, call)
	if fn == nil || fn.Pkg() != f.pass.Pkg || f.encoder(fn) || f.sender(fn) {
		return
	}
	sig := fn.Origin().Signature()
	if params := sig.Params(); params.Len() > 0 {
		for i, arg := range call.Args {
			if m := f.out(params.At(min(i, params.Len()-1))); m != 0 && !f.stays(arg, true, m) {
				f.pass.Reportf(arg.Pos(), "%s", f.message(m))
			}
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok && sig.Recv() != nil {
		if m := f.out(sig.Recv()); m != 0 && !f.stays(sel.X, true, m) {
			f.pass.Reportf(sel.X.Pos(), "%s", f.message(m))
		}
	}
}
