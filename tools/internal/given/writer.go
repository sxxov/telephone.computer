package given

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"
)

// WriterInputs returns the expressions written by calls directly on or into the variable that dst is rooted in.
// This index includes writes through io.Writer methods, buffer write methods, io.WriteString and the fmt.Fprint family.
// It is separate from Written and the walk's values so callers choose how to handle writes to arbitrary writers.
func (x *Index) WriterInputs(dst ast.Expr) []ast.Expr { return x.writerInputs[x.writerRoot(dst)] }

// recordWriterCall indexes the destination and operands of a statically named write call.
func (x *Index) recordWriterCall(call *ast.CallExpr, fn *types.Func) {
	if len(call.Args) == 0 {
		return
	}
	if fn.Signature().Recv() == nil {
		switch fn.FullName() {
		case "fmt.Fprint", "fmt.Fprintf", "fmt.Fprintln", "io.WriteString":
			x.recordWriterInputs(call.Args[0], call.Args[1:])
		}
		return
	}
	if !slices.Contains(writes, fn.Name()) {
		return
	}
	sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	if !ok {
		return
	}
	s := x.info.Selections[sel]
	if s == nil || !writesInto(fn) && (fn.Name() == "ReadFrom" || !ioWriter(s.Recv(), x.info.Types[sel.X].Addressable())) {
		return
	}
	if s.Kind() == types.MethodExpr {
		x.recordWriterInputs(call.Args[0], call.Args[1:])
	} else {
		x.recordWriterInputs(sel.X, call.Args)
	}
}

func (x *Index) recordWriterInputs(dst ast.Expr, args []ast.Expr) {
	if v := x.writerRoot(dst); v != nil {
		x.writerInputs[v] = append(x.writerInputs[v], args...)
	}
}

func (x *Index) writerRoot(dst ast.Expr) *types.Var {
	if u, ok := ast.Unparen(dst).(*ast.UnaryExpr); ok && u.Op == token.AND {
		dst = u.X
	}
	return x.root(dst)
}

// ioWriter checks the method of io.Writer structurally, including interfaces that embed it and concrete writers.
func ioWriter(t types.Type, addressable bool) bool {
	obj, _, _ := types.LookupFieldOrMethod(t, addressable, nil, "Write")
	fn, ok := obj.(*types.Func)
	if !ok {
		return false
	}
	sig := fn.Signature()
	p, r := sig.Params(), sig.Results()
	return !sig.Variadic() && p.Len() == 1 && r.Len() == 2 &&
		types.Identical(p.At(0).Type(), types.NewSlice(types.Typ[types.Byte])) &&
		types.Identical(r.At(0).Type(), types.Typ[types.Int]) &&
		types.Identical(r.At(1).Type(), types.Universe.Lookup("error").Type())
}
