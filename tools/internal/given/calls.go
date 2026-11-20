package given

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// What calls give a package's parameters, and hand back through them, and what the index tells an analyzer.

// recordCall records what call gives the parameters it reaches, and what append and copy write into their first
// argument. A method expression's call hands the receiver first, so it opens the parameters instead.
func (x *Index) recordCall(call *ast.CallExpr) {
	x.called[names.Ident(call.Fun)] = true
	if lit, ok := ast.Unparen(call.Fun).(*ast.FuncLit); ok {
		x.inPlace[lit] = true
		for p := range x.info.TypeOf(lit).(*types.Signature).Params().Variables() {
			x.track(lit, p, false)
		}
		x.call(call, lit)
		return
	}
	x.handed(call)
	fn, _ := typeutil.Callee(x.info, call).(*types.Func)
	if fn == nil {
		if b, ok := x.info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok && len(call.Args) > 1 {
			switch b.Name() {
			case "append":
				for _, arg := range call.Args[1:] {
					x.give(call.Args[0], value{arg, -1}, true)
					x.reach(call.Args[0], arg)
				}
			case "copy":
				x.give(call.Args[0], value{call.Args[1], -1}, true)
				x.reach(call.Args[0], call.Args[1])
			}
		}
		return
	}
	if i, ok := Destination(x.info, call); ok && i < len(call.Args) {
		x.destination(call, fn, i)
		if fn.Pkg() != x.pkg {
			return
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
		switch s := x.info.Selections[sel]; {
		case s != nil && s.Kind() == types.MethodExpr:
			x.openParams(fn)
			if ofBuffer(fn, writes) && len(call.Args) > 0 { // it writes into its first argument unrecorded
				x.opened(call.Args[0])
			}
			return
		case s != nil && fn.FullName() == encode: // into its encoder's buffer, once all are recorded (encoded)
			x.encodes = append(x.encodes, call)
		case s != nil && writesInto(fn): // a buffer's write method writes its arguments into the buffer
			for _, arg := range call.Args {
				x.give(sel.X, value{arg, -1}, true)
			}
			return
		}
	}
	for _, target := range x.reached(fn) {
		x.call(call, target)
	}
}

// destination records what call, of fn, writes into its i'th argument (Destination): what its other arguments and its
// receiver hold. Another package's function keeps no pointer to its target, so &target opens nothing, as a buffer's
// own methods do not; but a decoder's (decoders) does when what it can hold may run a method of the package's (runs),
// which writes into it what no call the index records shows.
func (x *Index) destination(call *ast.CallExpr, fn *types.Func, i int) {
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

// Buffers are the in-memory buffer types, whose write methods (writesInto) hold what they are given in the buffer.
var Buffers = []string{"bytes.Buffer", "strings.Builder"}

// writes are the names of a buffer's methods that write what they are given into it, ReadFrom what it reads.
var writes = []string{"Write", "WriteByte", "WriteRune", "WriteString", "ReadFrom"}

// keeps are the names of a buffer's methods that neither hand out its storage nor hand it to a reader or a writer of
// the code's, so that one called on a buffer held as a value, which takes its address, keeps no pointer to it: its
// writes but ReadFrom, Grow, Reset, Truncate, Len, Cap, Available, String and the Read and Unread methods. Bytes,
// AvailableBuffer and Next hand out a slice that shares the buffer's storage, and ReadFrom and WriteTo hand it to an
// io.Reader's Read or an io.Writer's Write, which may keep it.
var keeps = []string{
	"Write", "WriteByte", "WriteRune", "WriteString", "Grow", "Reset", "Truncate", "Len", "Cap", "Available", "String",
	"Read", "ReadByte", "ReadBytes", "ReadRune", "ReadString", "UnreadByte", "UnreadRune",
}

// writesInto reports whether fn is one of a buffer's write methods, promoted from an embedded buffer too.
func writesInto(fn *types.Func) bool { return ofBuffer(fn, writes) }

// ofBuffer reports whether fn is a buffer's method named one of among, promoted from an embedded buffer too.
func ofBuffer(fn *types.Func, among []string) bool {
	recv := fn.Signature().Recv()
	if recv == nil || !slices.Contains(among, fn.Name()) {
		return false
	}
	named := names.Named(recv.Type())
	return named != nil && slices.Contains(Buffers, names.Full(named.Obj()))
}

// reached are the functions a call of fn may run that the index tracks: fn's origin, or for one of the package's
// unexported interface methods each of its methods of that name.
func (x *Index) reached(fn *types.Func) []*types.Func {
	if recv := fn.Signature().Recv(); recv != nil && types.IsInterface(recv.Type()) {
		if fn.Pkg() == x.pkg && !fn.Exported() {
			return x.methods[fn.Name()]
		}
		return nil
	}
	return []*types.Func{fn.Origin()}
}

// call records what a call gives key's tracked parameters, a variadic one each of the rest, and each of another call's
// results the one it fills.
func (x *Index) call(call *ast.CallExpr, key any) {
	params := x.params[key]
	if len(params) == 0 || len(call.Args) == 0 {
		return
	}
	if tuple, ok := x.info.TypeOf(call.Args[0]).(*types.Tuple); ok && len(call.Args) == 1 {
		for i := range tuple.Len() {
			p := params[min(i, len(params)-1)]
			x.values[p] = append(x.values[p], value{call.Args[0], i})
		}
		return
	}
	for i, arg := range call.Args {
		p := params[min(i, len(params)-1)]
		x.values[p] = append(x.values[p], value{arg, -1})
	}
}

// openParams opens the parameters of each function a use of fn other than a call may run.
func (x *Index) openParams(fn *types.Func) {
	for _, target := range x.reached(fn) {
		for _, p := range x.params[target] {
			x.open[p] = true
		}
	}
}

// lateIn marks each named result of a function's type that a deferred call may set after any return: one a function
// literal in its body assigns, and one the body addresses, by & or a method's pointer receiver.
func (x *Index) lateIn(body *ast.BlockStmt, ftype *ast.FuncType) {
	named := map[*types.Var]bool{}
	if ftype.Results != nil {
		for _, field := range ftype.Results.List {
			for _, name := range field.Names {
				if v, ok := x.info.Defs[name].(*types.Var); ok {
					named[v] = true
				}
			}
		}
	}
	if body == nil || len(named) == 0 {
		return
	}
	late := func(target ast.Expr) {
		if v := x.root(target); v != nil && named[v] {
			x.late[v] = true
		}
	}
	ast.Inspect(body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.UnaryExpr:
			if node.Op == token.AND {
				late(node.X)
			}
		case *ast.SelectorExpr:
			if x.addressed(node) {
				late(node.X)
			}
		case *ast.FuncLit:
			ast.Inspect(node.Body, func(node ast.Node) bool {
				switch node := node.(type) {
				case *ast.AssignStmt:
					for _, target := range node.Lhs {
						late(target)
					}
				case *ast.IncDecStmt:
					late(node.X)
				case *ast.RangeStmt:
					late(node.Key)
					late(node.Value)
				}
				return true
			})
		}
		return true
	})
}

// root is the variable an assignment's target writes into, through fields, indexes, slices and dereferences, or nil.
func (x *Index) root(expr ast.Expr) *types.Var {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		v, _ := x.info.ObjectOf(expr).(*types.Var)
		return v
	case *ast.SelectorExpr:
		if sel := x.info.Selections[expr]; sel != nil && sel.Kind() == types.FieldVal {
			return x.root(expr.X)
		}
	case *ast.IndexExpr:
		return x.root(expr.X)
	case *ast.StarExpr:
		return x.root(expr.X)
	case *ast.SliceExpr:
		return x.root(expr.X)
	}
	return nil
}

// handBack gives what a function writes through each tracked parameter to each value the parameter is given, as to
// a call's argument &err or p, and what is written through a local into what it refers to to each variable, field or
// element it aliases, until none is given more: a function may write through its parameter what its callee wrote
// through its own, or through a local that aliases it.
func (x *Index) handBack() {
	done, reached := map[[2]ast.Expr]bool{}, map[[2]ast.Expr]bool{} // each pass's pairs: only the alias pass reaches
	for added := true; added; {
		added = false
		for v, ws := range x.through {
			if v.Kind() == types.RecvVar && fieldsOnly(v.Type()) { // what it writes through itself, its fields hold
				continue // its values hold what was written into their fields, which they do not alias
			}
			for _, w := range ws {
				for _, src := range x.values[v] {
					// a comma-ok's value aliases what it reads, as a plain index's does; its ok holds nothing
					if src.expr == nil || src.result > 0 || !Aliases(x.info, src.expr) || reached[[2]ast.Expr{src.expr, w}] {
						continue
					}
					reached[[2]ast.Expr{src.expr, w}] = true
					x.give(src.expr, value{w, -1}, true)
					x.reach(src.expr, w)
					added = true
				}
			}
		}
		for _, params := range x.params {
			for _, p := range params {
				for _, w := range x.written[p] {
					for _, arg := range x.values[p] {
						if arg.expr == nil || arg.result >= 0 || done[[2]ast.Expr{arg.expr, w}] {
							continue
						}
						done[[2]ast.Expr{arg.expr, w}] = true
						x.give(arg.expr, value{w, -1}, true)
						added = true
					}
				}
			}
		}
	}
}

// Files are the package's files the index holds: its own code, neither tests nor generated (scope.CodeFile). A rule
// that judges code by the index judges these, since what the index does not hold it does not show.
func (x *Index) Files() []*ast.File { return x.files }

// Valued reports whether id, an identifier of the index's files, names what it names other than as the function a
// call calls, through parentheses, a selector and an instantiation (names.Ident): a function so named is a value, whose
// calls no expression shows.
func (x *Index) Valued(id *ast.Ident) bool { return !x.called[id] }

// Opened reports whether v may be given a value the package does not show: an open variable, an exported field, a
// field of another package, a package's variable (which the index does not follow), or a function's variable the
// index does not track.
func (x *Index) Opened(v *types.Var) bool {
	switch {
	case v.IsField():
		return v.Pkg() != x.pkg || v.Exported() || x.open[v.Origin()]
	case v.Pkg() == nil || v.Parent() == v.Pkg().Scope():
		return true
	}
	_, tracked := x.values[v]
	return x.open[v] || !tracked
}

// Written is what the package writes into a part of v: through a field, an index, a slice, a dereference or a send,
// by append or copy, by a buffer's write method, or through a parameter v was handed to.
func (x *Index) Written(v *types.Var) []ast.Expr { return x.written[v] }

// Late reports whether v is a named result a function literal assigns or addresses, which a deferred call may set
// after any return.
func (x *Index) Late(v *types.Var) bool { return x.late[v] }

// Returns are the values lit's returns give, each once, but those of the literals inside it: what a return names, a
// bare return's named results, and a named result a deferred call may set (Late).
func (x *Index) Returns(lit *ast.FuncLit) []ast.Expr {
	var all []ast.Expr
	seen := map[ast.Expr]bool{}
	for _, ret := range x.returns[lit] {
		for _, v := range ret {
			if v.expr != nil && !seen[v.expr] {
				seen[v.expr] = true
				all = append(all, v.expr)
			}
		}
	}
	return all
}

// destinations are, by function, the argument a function writes into what its other arguments or its receiver hold.
var destinations = map[string]int{
	"encoding/json.Unmarshal": 1, "(*encoding/json.Decoder).Decode": 0, "errors.As": 1, "io.ReadFull": 1,
	"io.ReadAtLeast": 1, "unicode/utf8.EncodeRune": 0,
}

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

// Destination is the argument call writes into what its other arguments or its receiver hold, and true: a decoder's,
// errors.As's target, io's readers' buffer, utf8.EncodeRune's, or a Read or ReadAt method's first; or 0 and false for
// another call. Each analyzer that follows what such a call writes asks it.
func Destination(info *types.Info, call *ast.CallExpr) (int, bool) {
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

// Operands are the values errors.Join or fmt.Errorf makes its error of, the format included, and true; or nil and
// false for another call. Each analyzer that follows an error's making through them asks it.
func Operands(info *types.Info, call *ast.CallExpr) ([]ast.Expr, bool) {
	switch names.Full(typeutil.Callee(info, call)) {
	case "errors.Join", "fmt.Errorf":
		return call.Args, true
	}
	return nil, false
}
