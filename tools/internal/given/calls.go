package given

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// recordCall records what call gives the parameters it reaches, and what append, copy and the appenders write into
// their first argument. A method expression's call gives the receiver its first argument and the parameters the rest,
// but one of a buffer's write methods, which writes into its first argument what no recorded call shows.
func (x *Index) recordCall(call *ast.CallExpr) {
	x.called[names.FindIdent(call.Fun)] = true
	if lit, ok := ast.Unparen(call.Fun).(*ast.FuncLit); ok {
		x.inPlace[lit] = true
		for p := range x.info.TypeOf(lit).(*types.Signature).Params().Variables() {
			x.trackParam(lit, p, false)
		}
		x.recordCallArgs(call, lit)
		return
	}
	x.noteHandedRuns(call)
	fn, _ := typeutil.Callee(x.info, call).(*types.Func)
	if fn == nil {
		if b, ok := x.info.Uses[names.FindIdent(call.Fun)].(*types.Builtin); ok && len(call.Args) > 1 {
			switch b.Name() {
			case "append":
				for _, arg := range call.Args[1:] {
					x.give(call.Args[0], value{arg, -1}, true)
					x.recordReached(call.Args[0], arg)
				}
			case "copy":
				x.give(call.Args[0], value{call.Args[1], -1}, true)
				x.recordReached(call.Args[0], call.Args[1])
			}
		}
		return
	}
	x.recordWriterCall(call, fn)
	if slices.Contains(appenders, fn.FullName()) {
		into := 0
		if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
			if s := x.info.Selections[sel]; s != nil && s.Kind() == types.MethodExpr {
				into = 1 // a method expression takes its receiver first
			}
		}
		if into < len(call.Args) {
			x.give(call.Args[into], value{call, 0}, true)
			x.recordReached(call.Args[into], call)
		}
	}
	if i, ok := FindCallDestination(x.info, call); ok && i < len(call.Args) {
		x.recordDestination(call, fn, i)
		if fn.Pkg() != x.pkg {
			return
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
		switch s := x.info.Selections[sel]; {
		case s != nil && s.Kind() == types.MethodExpr && isOfBuffer(fn, writeMethods):
			if len(call.Args) > 0 {
				x.markOpened(call.Args[0])
			}
			return
		case s != nil && s.Kind() == types.MethodExpr:
			args := x.collectArgs(call)
			for _, target := range x.listReached(fn) {
				if recv := x.recvs[target]; recv != nil && len(args) > 0 {
					x.values[recv] = append(x.values[recv], args[0])
				}
				x.giveArgs(target, args[min(1, len(args)):])
			}
			return
		case s != nil && fn.FullName() == encodeMethod: // into its encoder's buffer, once all are recorded (encoded)
			x.encodes = append(x.encodes, call)
		case s != nil && writesInto(fn): // a buffer's write method writes its arguments into the buffer
			for _, arg := range call.Args {
				x.give(sel.X, value{arg, -1}, true)
			}
			return
		}
	}
	for _, target := range x.listReached(fn) {
		x.recordCallArgs(call, target)
	}
}

// collectArgs collects the values call hands its function: its arguments, or each result of the one call it is handed.
func (x *Index) collectArgs(call *ast.CallExpr) []value {
	if len(call.Args) == 1 {
		if tuple, ok := x.info.TypeOf(call.Args[0]).(*types.Tuple); ok {
			values := make([]value, tuple.Len())
			for i := range values {
				values[i] = value{call.Args[0], i}
			}
			return values
		}
	}
	values := make([]value, len(call.Args))
	for i, arg := range call.Args {
		values[i] = value{arg, -1}
	}
	return values
}

// recordDestination records what call, of fn, writes into its i'th argument (FindCallDestination): what its other
// arguments and its receiver hold. Another package's function keeps no pointer to its target, so &target opens nothing,
// as a buffer's own methods do not; but a decoder's (decoders) does when what it can hold may run a method of the
// package's (runs), which writes into it what no call the index records shows.
func (x *Index) recordDestination(call *ast.CallExpr, fn *types.Func, i int) {
	target := call.Args[i]
	if addr, ok := ast.Unparen(target).(*ast.UnaryExpr); ok && addr.Op == token.AND && fn.Pkg() != x.pkg &&
		!x.decodes(fn, addr.X) {
		x.kept[addr] = true
	}
	from := slices.Delete(slices.Clone(call.Args), i, i+1)
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
		if s := x.info.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			from = append(from, sel.X)
		}
	}
	for _, v := range from {
		x.give(&ast.StarExpr{X: target}, value{v, -1}, false)
	}
}

// recordCallArgs records what a call gives key's tracked parameters (collectArgs).
func (x *Index) recordCallArgs(call *ast.CallExpr, key any) { x.giveArgs(key, x.collectArgs(call)) }

// giveArgs gives key's tracked parameters args, in order, a variadic one each of the rest.
func (x *Index) giveArgs(key any, args []value) {
	params := x.params[key]
	if len(params) == 0 {
		return
	}
	for i, arg := range args {
		p := params[min(i, len(params)-1)]
		x.values[p] = append(x.values[p], arg)
	}
}

// destinations are, by function, the argument a function writes into what its other arguments or its receiver hold.
var destinations = map[string]int{
	"encoding/json.Unmarshal": 1, "(*encoding/json.Decoder).Decode": 0, "errors.As": 1, "io.ReadFull": 1,
	"io.ReadAtLeast": 1, "unicode/utf8.EncodeRune": 0,
}

// appenders are the functions whose first result extends their first argument, as append's does: they write the
// result's bytes into that argument's array when it has room, whether or not the result is kept, so the argument holds
// what the result holds. The result is what an analyzer judges, as a marshal's is by what it encodes.
var appenders = []string{"(google.golang.org/protobuf/proto.MarshalOptions).MarshalAppend"}

// decoders are the destinations' functions that run their target's UnmarshalJSON and UnmarshalText methods, and those
// of what it holds.
var decoders = []string{"encoding/json.Unmarshal", "(*encoding/json.Decoder).Decode"}

// decodes reports whether fn is a decoder (decoders) and what into names may run a method of the package's (runs).
func (x *Index) decodes(fn *types.Func, into ast.Expr) bool {
	return slices.Contains(decoders, fn.FullName()) && x.runs(x.info.TypeOf(into), map[types.Type]bool{})
}

// runs reports whether a value of type t may run a method of the package's: t, or what it holds through pointers,
// elements, keys and fields, is an interface, which may hold any, or has a method the package declares.
func (x *Index) runs(t types.Type, seen map[types.Type]bool) bool {
	t = types.Unalias(t)
	if seen[t] {
		return false
	}
	seen[t] = true
	if named, ok := t.(*types.Named); ok {
		for m := range named.Origin().Methods() {
			if m.Pkg() == x.pkg {
				return true
			}
		}
	}
	switch u := t.Underlying().(type) {
	case *types.Interface:
		return true
	case *types.Pointer:
		return x.runs(u.Elem(), seen)
	case *types.Slice:
		return x.runs(u.Elem(), seen)
	case *types.Array:
		return x.runs(u.Elem(), seen)
	case *types.Map:
		return x.runs(u.Key(), seen) || x.runs(u.Elem(), seen)
	case *types.Struct:
		for field := range u.Fields() {
			if x.runs(field.Type(), seen) {
				return true
			}
		}
	}
	return false
}

// FindCallDestination returns the argument call writes into what its other arguments or its receiver hold, and true: a
// decoder's, errors.As's target, io's readers' buffer, utf8.EncodeRune's, or a Read or ReadAt method's first; or 0 and
// false for another call. Each analyzer that follows what such a call writes asks it.
func FindCallDestination(info *types.Info, call *ast.CallExpr) (int, bool) {
	if fn := typeutil.StaticCallee(info, call); fn != nil {
		if i, ok := destinations[fn.FullName()]; ok {
			return i, true
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok && (sel.Sel.Name == "Read" || sel.Sel.Name == "ReadAt") {
		if s := info.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			return 0, true
		}
	}
	return 0, false
}

// ListCallOperands returns the values errors.Join or fmt.Errorf makes its error of, the format included, and true; or
// nil and false for another call. Each analyzer that follows an error's making through them asks it.
func ListCallOperands(info *types.Info, call *ast.CallExpr) ([]ast.Expr, bool) {
	switch names.FormatFull(typeutil.Callee(info, call)) {
	case "errors.Join", "fmt.Errorf":
		return call.Args, true
	}
	return nil, false
}
