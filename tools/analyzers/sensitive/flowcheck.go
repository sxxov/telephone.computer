package sensitive

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"
	"strings"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// check reports each revealed value in decl that goes where it may leave, as consumed says in a consumer's body, and
// on the content path each error made outside it.
func (f *flow) check(decl *ast.FuncDecl) {
	fn, _ := f.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	allowed, allowedForeign := f.allowed, f.allowedForeign
	if f.consumer(decl) {
		allowed, allowedForeign = f.consumed, f.consumedForeign
	}
	var stack []ast.Node
	ast.Inspect(decl.Body, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		if _, ok := node.(*ast.FuncType); ok || f.pass.TypesInfo.Types[asExpr(node)].IsType() {
			return false // a type and a literal's parameters hold no value
		}
		if call, ok := node.(*ast.CallExpr); ok {
			for _, x := range f.writtenOut(call) {
				f.pass.Reportf(x.Pos(), "%s", f.message())
			}
		}
		if x, ok := node.(ast.Expr); ok && len(stack) > 0 && !f.name(x, stack[len(stack)-1]) {
			switch m := f.taint(x); {
			case m != 0 && !allowed(x, m, stack, fn):
				f.pass.Reportf(x.Pos(), "%s", f.message())
			case m == 0 && f.foreign(x) && !allowedForeign(x, stack):
				f.pass.Reportf(x.Pos(), "an error made outside server/ingest and server/llm goes where it may leave the "+
					"content path, and its text may hold what it was given: wrap it in sensitive.NewErr first")
			}
		}
		stack = append(stack, node)
		return true
	})
}

// writtenOut are call's arguments, and its receiver, that a function of the package writes a revealed value into what
// they refer to (outs), where that does not stay: a package variable, or an exported function's parameter or receiver.
func (f *flow) writtenOut(call *ast.CallExpr) []ast.Expr {
	fn := typeutil.StaticCallee(f.pass.TypesInfo, call)
	if fn == nil || fn.Pkg() != f.pass.Pkg || f.encoder(fn) || f.sender(fn) {
		return nil
	}
	sig := fn.Origin().Signature()
	var out []ast.Expr
	for i, arg := range call.Args {
		if params := sig.Params(); params.Len() > 0 && f.outs[params.At(min(i, params.Len()-1))] != 0 &&
			!f.stays(arg, true) {
			out = append(out, arg)
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok && sig.Recv() != nil && f.outs[sig.Recv()] != 0 &&
		!f.stays(sel.X, true) {
		out = append(out, sel.X)
	}
	return out
}

func asExpr(node ast.Node) ast.Expr {
	x, _ := node.(ast.Expr)
	return x
}

// name says x names what its parent selects or a struct literal sets, and is no value itself.
func (f *flow) name(x ast.Expr, parent ast.Node) bool {
	switch parent := parent.(type) {
	case *ast.SelectorExpr:
		return x == parent.Sel
	case *ast.KeyValueExpr: // a struct's field, which only a map's or an array's key is not
		return x == parent.Key && f.pass.TypesInfo.Types[x].Type == nil
	}
	return false
}

func (f *flow) message() string {
	if f.content {
		return "a revealed value goes where it may leave the content path: only sensitive.NewText, " +
			"sensitive.NewMedia, the request encoder and facts (a length, a comparison) may take one"
	}
	return "a revealed secret goes where it may leave: only its consumer (scope.Encoders) and facts (a length, a " +
		"comparison) may take one"
}

// allowed says the revealed x, which holds m, may go where its parent, the top of stack, takes it in fn.
func (f *flow) allowed(x ast.Expr, m mark, stack []ast.Node, fn *types.Func) bool {
	info := f.pass.TypesInfo
	switch parent := stack[len(stack)-1].(type) {
	case *ast.CallExpr:
		return x == parent.Fun || f.takes(parent, x)
	case *ast.SelectorExpr:
		if sel, ok := info.Selections[parent]; !ok || sel.Kind() == types.FieldVal {
			return true
		}
		call, ok := stack[len(stack)-2].(*ast.CallExpr) // a method takes its receiver as its call does
		return ok && call.Fun == parent && f.takes(call, x)
	case *ast.IndexExpr:
		_, isMap := info.TypeOf(parent.X).Underlying().(*types.Map)
		switch stmt := stack[len(stack)-2].(type) {
		case *ast.AssignStmt: // a map's key is kept, in the map
			return !isMap || x != parent.Index || !slices.Contains(stmt.Lhs, ast.Expr(parent)) || f.stays(parent.X, true)
		case *ast.IncDecStmt:
			return !isMap || x != parent.Index || f.stays(parent.X, true)
		}
		return true
	case *ast.BinaryExpr, *ast.UnaryExpr, *ast.ParenExpr, *ast.StarExpr, *ast.SliceExpr, *ast.TypeAssertExpr,
		*ast.ValueSpec, *ast.RangeStmt, *ast.ExprStmt, *ast.SwitchStmt, *ast.CaseClause, *ast.IncDecStmt,
		*ast.GoStmt, *ast.DeferStmt:
		return true
	case *ast.KeyValueExpr:
		return f.keeps(stack[len(stack)-2].(*ast.CompositeLit))
	case *ast.CompositeLit:
		return f.keeps(parent)
	case *ast.SendStmt:
		return x == parent.Chan || f.stays(parent.Chan, true)
	case *ast.AssignStmt:
		if slices.Contains(parent.Lhs, x) {
			return true
		}
		if len(parent.Lhs) == len(parent.Rhs) {
			return f.stays(parent.Lhs[slices.Index(parent.Rhs, x)], false)
		}
		for i, lhs := range parent.Lhs {
			if f.result(x, i) != 0 && !f.stays(lhs, false) {
				return false
			}
		}
		return true
	case *ast.ReturnStmt:
		return f.returned(x, parent, stack, fn)
	}
	return false
}

// returned says a return may hand back x: from a function literal a followed call runs, or from a function only the
// package calls; and from one of scope.Answers, what an answer holds as a result that is not an error.
func (f *flow) returned(x ast.Expr, ret *ast.ReturnStmt, stack []ast.Node, fn *types.Func) bool {
	for _, node := range slices.Backward(stack) {
		if lit, ok := node.(*ast.FuncLit); ok {
			return f.kept[lit]
		}
	}
	if !f.open(fn) {
		return true
	}
	if !slices.Contains(scope.Answers, fn.FullName()) {
		return false
	}
	results := fn.Signature().Results()
	answer := func(m mark, i int) bool {
		return m&^answered == 0 && (m == 0 || !holdsError(results.At(i).Type(), map[types.Type]bool{}))
	}
	if len(ret.Results) == results.Len() {
		return answer(f.taint(x), slices.Index(ret.Results, x))
	}
	for i := range results.Len() { // return g(): each of its results
		if !answer(f.result(x, i), i) {
			return false
		}
	}
	return true
}

// stays says a write into lhs keeps what it writes where the rule follows it: in _, a local variable or what one
// refers to, or a field of the package's own. A write into a package variable leaves, and into another package's
// struct; so does one into a named result of a function whose callers are unknown, or through its parameters or its
// receiver into what they refer to. A local refers to what each variable or element it was assigned names (aliased),
// so a write through it goes where one through them would. through says the write goes into what lhs refers to.
func (f *flow) stays(lhs ast.Expr, through bool) bool {
	return f.staysIn(lhs, through, map[*types.Var]bool{})
}

func (f *flow) staysIn(lhs ast.Expr, through bool, seen map[*types.Var]bool) bool {
	if ident, ok := ast.Unparen(lhs).(*ast.Ident); ok && ident.Name == "_" {
		return true
	}
	v := root(f.pass.TypesInfo, lhs)
	if v == nil || f.foreignField(lhs) {
		return false
	}
	if r, ok := f.results[v]; ok && f.open(r.fn) {
		return false
	}
	owner, isParam := f.params[v]
	recv := f.receivers[v]
	switch {
	case !through && !f.reaches(lhs):
		return true
	case isParam:
		return !f.open(owner.fn)
	case recv != nil:
		return !f.open(recv)
	case seen[v]:
		return true
	}
	seen[v] = true
	for _, source := range f.sources[v] {
		if aliased(f.pass.TypesInfo, source) && !f.staysIn(source, true, seen) {
			return false
		}
	}
	return true
}

// aliased says x names a variable, a field or an element, or takes one's address, so that a local assigned x refers to
// what x does: what a write through it changes.
func aliased(info *types.Info, x ast.Expr) bool {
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
	case *ast.UnaryExpr: // but a composite literal's address, a new value
		return x.Op == token.AND && aliased(info, x.X)
	}
	return false
}

// reaches says a write into lhs changes what the variable it names refers to.
func (f *flow) reaches(lhs ast.Expr) bool {
	info := f.pass.TypesInfo
	switch lhs := ast.Unparen(lhs).(type) {
	case *ast.SelectorExpr:
		_, pointer := info.TypeOf(lhs.X).Underlying().(*types.Pointer)
		return pointer || f.reaches(lhs.X)
	case *ast.IndexExpr:
		return reference(info.TypeOf(lhs.X)) || f.reaches(lhs.X)
	case *ast.SliceExpr:
		return reference(info.TypeOf(lhs.X)) || f.reaches(lhs.X)
	case *ast.StarExpr:
		return true
	case *ast.UnaryExpr:
		return f.reaches(lhs.X)
	}
	return false
}

// foreignField says lhs writes into another package's struct.
func (f *flow) foreignField(lhs ast.Expr) bool {
	return f.selects(lhs, func(sel *types.Selection) bool { return sel == nil || sel.Obj().Pkg() != f.pass.Pkg })
}

// selects says a selector on lhs's path, from lhs down to the variable it writes into, is one that is says of: a
// field's selection, or nil for another package's variable.
func (f *flow) selects(lhs ast.Expr, is func(*types.Selection) bool) bool {
	switch lhs := ast.Unparen(lhs).(type) {
	case *ast.SelectorExpr:
		return is(f.pass.TypesInfo.Selections[lhs]) || f.selects(lhs.X, is)
	case *ast.IndexExpr:
		return f.selects(lhs.X, is)
	case *ast.SliceExpr:
		return f.selects(lhs.X, is)
	case *ast.StarExpr:
		return f.selects(lhs.X, is)
	case *ast.UnaryExpr:
		return f.selects(lhs.X, is)
	}
	return false
}

// keeps says a composite literal may hold a revealed value: a slice, array or map, or a struct the package declares.
func (f *flow) keeps(lit *ast.CompositeLit) bool {
	t := f.pass.TypesInfo.TypeOf(lit)
	st, isStruct := t.Underlying().(*types.Struct)
	if !isStruct {
		return true
	}
	if named := names.Named(t); named != nil {
		return named.Obj().Pkg() == f.pass.Pkg
	}
	return st.NumFields() == 0 || st.Field(0).Pkg() == f.pass.Pkg
}

// takes says call may take the revealed x, an argument or its receiver: a conversion; a builtin other than print,
// println and panic; sensitive's wrapping functions; an encoder or the sender; the package's own functions; a pure
// function; a function that writes into a destination that stays; a buffer that stays, and a JSON encoder made over
// one; a followed call of a function parameter; and Close.
func (f *flow) takes(call *ast.CallExpr, x ast.Expr) bool {
	info := f.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return true
	}
	if b, ok := info.Uses[names.Ident(call.Fun)].(*types.Builtin); ok {
		switch b.Name() {
		case "print", "println", "panic":
			return false
		case "copy", "append":
			return x == call.Args[0] || f.stays(call.Args[0], true)
		}
		return true
	}
	fn := typeutil.StaticCallee(info, call)
	sel, _ := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	if i, ok := f.destination(fn, sel); ok {
		return i < len(call.Args) && (x == call.Args[i] || f.stays(call.Args[i], true))
	}
	if sel != nil && (sel.Sel.Name == "Close" || sel.Sel.Name == "Error") && len(call.Args) == 0 && x == sel.X {
		return true // Error's text is followed in turn
	}
	if fn == nil {
		return len(f.followed(call)) > 0
	}
	receiver := ""
	if sel != nil {
		receiver = typeName(info.TypeOf(sel.X))
	}
	switch {
	case fn.Pkg() != nil && fn.Pkg().Path() == scope.Sensitive && strings.HasPrefix(fn.Name(), "New"):
		return true
	case f.encoder(fn), f.sender(fn), fn.Pkg() == f.pass.Pkg:
		return true
	case slices.Contains(buffers, receiver):
		return isPure(fn) && f.stays(sel.X, true)
	case fn.FullName() == "encoding/json.NewEncoder":
		return slices.Contains(buffers, typeName(info.TypeOf(call.Args[0])))
	case receiver == "encoding/json.Encoder":
		return f.encodesInto(sel.X) != nil
	}
	_, followed := f.funcArgs(call)
	return isPure(fn) && followed
}

// allowedForeign says the foreign error x may go where its parent, the top of stack, takes it: where errs.go follows
// it (an assignment, a send, a return, a struct of the content path's), to errors' and fmt's error functions, to
// sensitive.NewErr and to the content path's functions; and its methods and fields, whose results the rule checks.
func (f *flow) allowedForeign(x ast.Expr, stack []ast.Node) bool {
	info := f.pass.TypesInfo
	switch parent := stack[len(stack)-1].(type) {
	case *ast.CallExpr:
		if x == parent.Fun || info.Types[parent.Fun].IsType() {
			return true
		}
		if b, ok := info.Uses[names.Ident(parent.Fun)].(*types.Builtin); ok {
			return b.Name() != "print" && b.Name() != "println" && b.Name() != "panic"
		}
		fn := typeutil.StaticCallee(info, parent)
		sel, _ := ast.Unparen(parent.Fun).(*ast.SelectorExpr)
		if i, ok := f.destination(fn, sel); ok && i < len(parent.Args) && x == parent.Args[i] {
			return true // a destination is written, not read
		}
		if fn == nil {
			return false
		}
		switch fn.FullName() {
		case "errors.Is", "errors.As", "errors.Join", "errors.Unwrap", "fmt.Errorf", scope.Sensitive + ".NewErr":
			return true
		}
		return mine(fn)
	case *ast.AssignStmt:
		if slices.Contains(parent.Lhs, x) {
			return true
		}
		for _, lhs := range parent.Lhs {
			if ident, ok := ast.Unparen(lhs).(*ast.Ident); ok && ident.Name == "_" {
				continue
			}
			if root(info, lhs) == nil || f.foreignField(lhs) {
				return false
			}
		}
		return true
	case *ast.KeyValueExpr:
		lit := stack[len(stack)-2].(*ast.CompositeLit)
		return f.keeps(lit) || f.errs.holdsError(info.TypeOf(lit))
	case *ast.CompositeLit:
		return f.keeps(parent) || f.errs.holdsError(info.TypeOf(parent))
	case *ast.SelectorExpr, *ast.BinaryExpr, *ast.UnaryExpr, *ast.ParenExpr, *ast.StarExpr, *ast.IndexExpr,
		*ast.SliceExpr, *ast.TypeAssertExpr, *ast.ValueSpec, *ast.RangeStmt, *ast.ExprStmt, *ast.SwitchStmt,
		*ast.TypeSwitchStmt, *ast.CaseClause, *ast.ReturnStmt, *ast.SendStmt, *ast.GoStmt, *ast.DeferStmt:
		return true
	}
	return false
}
