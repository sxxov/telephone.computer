package given

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// What a write gives the variables and fields it is reached through, and what it reaches through a local that aliases
// another value.

// give records v given to target: a variable, a field, or what a pointer, slice, map or channel target refers to,
// which is a write into part of each variable and field it is reached through (part).
func (x *Index) give(target ast.Expr, v value, part bool) {
	switch target := ast.Unparen(target).(type) {
	case *ast.Ident:
		if obj, ok := x.info.ObjectOf(target).(*types.Var); ok && target.Name != "_" && obj.Parent() != x.pkg.Scope() {
			x.values[obj] = append(x.values[obj], v)
			if part && v.expr != nil {
				x.written[obj] = append(x.written[obj], v.expr)
			}
		}
	case *ast.SelectorExpr:
		if sel := x.info.Selections[target]; sel != nil && sel.Kind() == types.FieldVal {
			field := sel.Obj().(*types.Var).Origin()
			if field.Pkg() == x.pkg {
				x.values[field] = append(x.values[field], v)
				x.fieldValue(field, v)
			}
			x.give(target.X, v, true)
			if sel.Indirect() {
				x.reach(target.X, v.expr)
			}
		}
	case *ast.IndexExpr:
		if _, isMap := x.info.TypeOf(target.X).Underlying().(*types.Map); isMap {
			x.give(target.X, value{target.Index, -1}, true)
			x.reach(target.X, target.Index)
		}
		x.give(target.X, v, true)
		if Reference(x.info.TypeOf(target.X)) {
			x.reach(target.X, v.expr)
		}
	case *ast.StarExpr:
		x.give(target.X, v, true)
		x.reach(target.X, v.expr)
	case *ast.SliceExpr:
		x.give(target.X, v, true)
		if Reference(x.info.TypeOf(target.X)) {
			x.reach(target.X, v.expr)
		}
	case *ast.UnaryExpr: // a write through &x writes x
		if target.Op == token.AND {
			x.give(target.X, v, part)
		}
	}
}

// reach records w written through target, a local, into what it refers to.
func (x *Index) reach(target ast.Expr, w ast.Expr) {
	if id, ok := ast.Unparen(target).(*ast.Ident); ok && w != nil {
		if obj, ok := x.info.ObjectOf(id).(*types.Var); ok && id.Name != "_" && obj.Parent() != x.pkg.Scope() {
			x.through[obj] = append(x.through[obj], w)
		}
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

// keeping reports whether sel is called, and is a buffer's method that keeps no pointer to it (keeps).
func (x *Index) keeping(sel *ast.SelectorExpr) bool {
	fn, ok := x.info.Selections[sel].Obj().(*types.Func)
	return ok && x.called[sel.Sel] && ofBuffer(fn, keeps)
}

// writer reports whether sel is a buffer's write method taken as a value, whose calls write into the buffer what no
// call the index records shows.
func (x *Index) writer(sel *ast.SelectorExpr) bool {
	s := x.info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal || x.called[sel.Sel] {
		return false
	}
	fn, ok := s.Obj().(*types.Func)
	return ok && writesInto(fn)
}

// encode is a JSON encoder's method that writes what it is handed into the writer the encoder was made over.
const encode = "(*encoding/json.Encoder).Encode"

// encoded gives, once the files are recorded, the buffer each JSON encoder an Encode call is made on was made over
// (EncodesInto) each value the call is handed, as a buffer's write method does.
func (x *Index) encoded() {
	for _, call := range x.encodes {
		if buf := x.EncodesInto(ast.Unparen(call.Fun).(*ast.SelectorExpr).X); buf != nil {
			for _, arg := range call.Args {
				x.give(buf, value{arg, -1}, true)
			}
		}
	}
}

// EncodesInto is the buffer an encoder was made over, or nil: enc is json.NewEncoder(buf) of a buffer (Buffers), or a
// local the package shows every value of (not Opened) whose sole value is one.
func (x *Index) EncodesInto(enc ast.Expr) ast.Expr {
	enc = ast.Unparen(enc)
	if id, ok := enc.(*ast.Ident); ok {
		v, ok := x.info.Uses[id].(*types.Var)
		if !ok || x.Opened(v) || len(x.values[v]) != 1 || x.values[v][0].expr == nil || x.values[v][0].result >= 0 {
			return nil
		}
		enc = ast.Unparen(x.values[v][0].expr)
	}
	call, ok := enc.(*ast.CallExpr)
	if !ok || len(call.Args) != 1 || names.Full(typeutil.StaticCallee(x.info, call)) != "encoding/json.NewEncoder" {
		return nil
	}
	if named := names.Named(x.info.TypeOf(call.Args[0])); named != nil && slices.Contains(Buffers, names.Full(named.Obj())) {
		return call.Args[0]
	}
	return nil
}

// selected gives the receiver of each method sel, a method's selection called or not, may run what sel selects it on.
func (x *Index) selected(sel *ast.SelectorExpr) {
	s := x.info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal {
		return
	}
	for _, target := range x.reached(s.Obj().(*types.Func)) {
		if recv := x.recvs[target]; recv != nil {
			x.values[recv] = append(x.values[recv], value{sel.X, -1})
		}
	}
}

// fieldsOnly reports whether t, through a pointer, is a struct, so that a write through a value of it is a write
// into one of its fields, which the index tracks by field.
func fieldsOnly(t types.Type) bool {
	if ptr, ok := t.Underlying().(*types.Pointer); ok {
		t = ptr.Elem()
	}
	_, ok := t.Underlying().(*types.Struct)
	return ok
}

// Reference reports whether a value of type t refers to what a write through it changes: a pointer, slice, map or
// channel.
func Reference(t types.Type) bool {
	switch t.Underlying().(type) {
	case *types.Pointer, *types.Slice, *types.Map, *types.Chan:
		return true
	}
	return false
}

// Aliases reports whether x names a variable, a field or an element, or takes one's address, so that a variable given
// x refers to what x does: what a write through it changes. A composite literal's address is a new value.
func Aliases(info *types.Info, x ast.Expr) bool {
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		_, ok := info.ObjectOf(x).(*types.Var)
		return ok
	case *ast.SelectorExpr:
		if sel := info.Selections[x]; sel != nil {
			return sel.Kind() == types.FieldVal
		}
		_, ok := info.ObjectOf(x.Sel).(*types.Var) // another package's variable
		return ok
	case *ast.IndexExpr, *ast.SliceExpr, *ast.StarExpr:
		return true
	case *ast.UnaryExpr:
		return x.Op == token.AND && Aliases(info, x.X)
	}
	return false
}

// Aliased are the values v, a local, was given that it may alias (Aliases), each a variable, a field or an element, or
// its address, which a write through v changes too: by an assignment, a range, or one of a comma-ok's values, but not
// what is written into a part of v.
func (x *Index) Aliased(v *types.Var) []ast.Expr {
	var aliased []ast.Expr
	for _, val := range x.values[v] {
		if x.aliases(v, val) {
			aliased = append(aliased, val.expr)
		}
	}
	return aliased
}

// aliases excludes writes into a part of v. A comma-ok's value can alias what it reads, but its ok holds nothing.
func (x *Index) aliases(v *types.Var, val value) bool {
	return val.expr != nil && val.result <= 0 && Aliases(x.info, val.expr) && !slices.Contains(x.written[v], val.expr)
}
