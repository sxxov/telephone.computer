// Package interceptors reports product code that reads a Connect message through connect's interceptor types. An
// interceptor sees every call, and a message's String() prints every field, raw content included, so what it logs or
// keeps comes from the call's metadata alone.
//
// AnyRequest, AnyResponse and the streaming conns carry the message, and so does any value that holds one: a struct
// with such a field, a slice, a pointer. Code may call their metadata methods (Spec, Peer, the headers and trailers)
// and put a carrying value only where a carrying value goes: the next function's parameter, a result, a variable, a
// field or an element of a carrying type, each held to the same rule, so the message cannot leave. It may not call
// Any, Receive or Send, override them in a wrapper, assert the value to a concrete request, or pass it where any value
// goes, as to a logger, fmt or a type parameter. Handlers take a typed *connect.Request and read its message as they
// must; tests may read what an interceptor passed on.
package interceptors

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports reads of a Connect message through connect's interceptor types.
var Analyzer = &analysis.Analyzer{
	Name: "interceptors",
	Doc:  "reports code that reads a Connect message through an interceptor type: an interceptor reads only metadata",
	Run:  run,
}

const connect = "connectrpc.com/connect"

// metadata are connect's interceptor types, each with the methods that read only the call's metadata.
var metadata = map[string]map[string]bool{
	"AnyRequest":  {"Spec": true, "Peer": true, "Header": true, "HTTPMethod": true},
	"AnyResponse": {"Header": true, "Trailer": true},
	"StreamingHandlerConn": {
		"Spec": true, "Peer": true, "RequestHeader": true, "ResponseHeader": true, "ResponseTrailer": true,
	},
	"StreamingClientConn": {
		"Spec": true, "Peer": true, "RequestHeader": true, "ResponseHeader": true, "ResponseTrailer": true,
		"CloseRequest": true, "CloseResponse": true,
	},
}

type checker struct {
	pass  *analysis.Pass
	carry map[types.Type]bool
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) {
		return nil, nil
	}
	c := &checker{pass: pass, carry: map[types.Type]bool{}}
	for _, file := range pass.Files {
		if ast.IsGenerated(file) || scope.TestFile(pass, file) {
			continue
		}
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			switch node := node.(type) {
			case *ast.FuncDecl:
				c.checkOverride(node)
			case *ast.SelectorExpr:
				c.checkMethod(node)
			}
			if expr, ok := node.(ast.Expr); ok && len(stack) > 0 {
				c.checkValue(expr, stack)
			}
			return true
		})
	}
	return nil, nil
}

// carrier returns the name of the connect interceptor type t is, or "".
func carrier(t types.Type) string {
	named, ok := types.Unalias(t).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || named.Obj().Pkg().Path() != connect {
		return ""
	}
	if _, ok := metadata[named.Obj().Name()]; !ok {
		return ""
	}
	return named.Obj().Name()
}

// carries reports whether a value of type t holds an interceptor type, so its message could be read from it.
func (c *checker) carries(t types.Type) bool {
	if t == nil {
		return false
	}
	if known, ok := c.carry[t]; ok {
		return known
	}
	c.carry[t] = false // a type that refers to itself carries only through another of its parts
	c.carry[t] = c.holds(t)
	return c.carry[t]
}

func (c *checker) holds(t types.Type) bool {
	if carrier(t) != "" {
		return true
	}
	switch t := types.Unalias(t).Underlying().(type) {
	case *types.Pointer:
		return c.carries(t.Elem())
	case *types.Slice:
		return c.carries(t.Elem())
	case *types.Array:
		return c.carries(t.Elem())
	case *types.Chan:
		return c.carries(t.Elem())
	case *types.Map:
		return c.carries(t.Key()) || c.carries(t.Elem())
	case *types.Struct:
		for i := range t.NumFields() {
			if c.carries(t.Field(i).Type()) {
				return true
			}
		}
	case *types.Interface:
		for i := range t.NumEmbeddeds() {
			if c.carries(t.EmbeddedType(i)) {
				return true
			}
		}
	case *types.Tuple:
		for i := range t.Len() {
			if c.carries(t.At(i).Type()) {
				return true
			}
		}
	}
	return false
}

// checkMethod reports a method of an interceptor type that is not a metadata method, however it is reached: on the
// value, through a struct that embeds it, or as a method value.
func (c *checker) checkMethod(sel *ast.SelectorExpr) {
	fn, ok := c.pass.TypesInfo.Uses[sel.Sel].(*types.Func)
	if !ok || fn.Signature().Recv() == nil {
		return
	}
	name := carrier(fn.Signature().Recv().Type())
	if name != "" && !metadata[name][fn.Name()] {
		c.pass.Reportf(sel.Sel.Pos(), "%s.%s reads the message, whose String() prints every field: read only the "+
			"call's metadata", name, fn.Name())
	}
}

// checkOverride reports a method that takes the place of a message method of an interceptor type its receiver embeds,
// such as Send on a wrapped stream: it is handed every message.
func (c *checker) checkOverride(decl *ast.FuncDecl) {
	fn, ok := c.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	if !ok || fn.Signature().Recv() == nil {
		return
	}
	recv := fn.Signature().Recv().Type()
	if ptr, ok := recv.(*types.Pointer); ok {
		recv = ptr.Elem()
	}
	st, ok := recv.Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i := range st.NumFields() {
		field := st.Field(i)
		name := carrier(field.Type())
		if !field.Embedded() || name == "" || metadata[name][fn.Name()] {
			continue
		}
		if obj, _, _ := types.LookupFieldOrMethod(field.Type(), false, nil, fn.Name()); obj != nil {
			c.pass.Reportf(decl.Name.Pos(), "%s overrides %s.%s, which is handed the message: wrap only the "+
				"metadata methods", fn.Name(), name, fn.Name())
		}
	}
}

// checkValue reports a value that carries a message used where the message could be read from it.
func (c *checker) checkValue(expr ast.Expr, stack []ast.Node) {
	tv, ok := c.pass.TypesInfo.Types[expr]
	if !ok || !tv.IsValue() || !c.carries(tv.Type) || c.kept(expr, stack) {
		return
	}
	c.pass.Reportf(expr.Pos(), "hands a %s where any value goes, message and all: keep it in its own type and read "+
		"only the call's metadata", types.TypeString(tv.Type, c.qualifier))
}

func (c *checker) qualifier(pkg *types.Package) string {
	if pkg == c.pass.Pkg {
		return ""
	}
	return pkg.Name()
}

// kept reports whether expr, a value that carries a message, is used in its parent only in a way that keeps it where
// this rule judges it again: in a carrying slot, under a selector, index or dereference whose result is judged in
// turn, compared, or discarded.
func (c *checker) kept(expr ast.Expr, stack []ast.Node) bool {
	switch parent := stack[len(stack)-1].(type) {
	case *ast.ParenExpr, *ast.StarExpr, *ast.SelectorExpr, *ast.SliceExpr, *ast.ExprStmt, *ast.GoStmt,
		*ast.DeferStmt:
		return true
	case *ast.IndexExpr:
		return parent.X == expr
	case *ast.UnaryExpr:
		return parent.Op == token.AND || parent.Op == token.ARROW
	case *ast.BinaryExpr:
		return parent.Op == token.EQL || parent.Op == token.NEQ
	case *ast.RangeStmt:
		return parent.X != expr || parent.Tok != token.ASSIGN // a := range gives its variables the element's type
	case *ast.SendStmt:
		ch, ok := c.typeOf(parent.Chan).Underlying().(*types.Chan)
		return parent.Chan == expr || ok && c.carries(ch.Elem())
	case *ast.CallExpr:
		return parent.Fun == expr || c.intoArguments(parent, expr)
	case *ast.AssignStmt:
		i := slices.Index(parent.Rhs, expr)
		if i < 0 {
			return true // assigned to
		}
		return c.into(expr, c.slots(parent.Lhs, len(parent.Rhs), i))
	case *ast.ValueSpec:
		if parent.Type == nil {
			return true // the variables take the value's type
		}
		return c.carries(c.typeOf(parent.Type))
	case *ast.ReturnStmt:
		results := c.results(stack)
		i := slices.Index(parent.Results, expr)
		if results == nil {
			return false
		}
		want := make([]types.Type, results.Len())
		for j := range want {
			want[j] = results.At(j).Type()
		}
		return c.into(expr, slot(want, len(parent.Results), i))
	case *ast.CompositeLit:
		return c.carries(c.element(parent, slices.Index(parent.Elts, expr), false))
	case *ast.KeyValueExpr:
		lit, ok := stack[len(stack)-2].(*ast.CompositeLit)
		return ok && c.carries(c.element(lit, slices.Index(lit.Elts, ast.Expr(parent)), parent.Key == expr))
	}
	return false
}

func (c *checker) typeOf(expr ast.Expr) types.Type {
	if t := c.pass.TypesInfo.TypeOf(expr); t != nil {
		return t
	}
	return types.Typ[types.Invalid]
}

// into reports whether every carrying part of expr's value goes into a carrying slot of want: one slot for a value,
// one per result for a call that gives several. A nil slot discards its value.
func (c *checker) into(expr ast.Expr, want []types.Type) bool {
	have := []types.Type{c.typeOf(expr)}
	if tuple, ok := have[0].(*types.Tuple); ok {
		have = have[:0]
		for i := range tuple.Len() {
			have = append(have, tuple.At(i).Type())
		}
	}
	if len(have) != len(want) {
		return false
	}
	for i := range have {
		if want[i] != nil && c.carries(have[i]) && !c.carries(want[i]) {
			return false
		}
	}
	return true
}

// slot narrows the slots a list of values fills to those value i fills: all of them when one value fills several.
func slot(slots []types.Type, values, i int) []types.Type {
	switch {
	case values == 1:
		return slots
	case values == len(slots) && i < len(slots):
		return slots[i : i+1]
	}
	return nil
}

// slots are the types of an assignment's left-hand side, value i's among them; the blank identifier discards.
func (c *checker) slots(lhs []ast.Expr, values, i int) []types.Type {
	all := make([]types.Type, len(lhs))
	for j, expr := range lhs {
		if ident, ok := expr.(*ast.Ident); !ok || ident.Name != "_" {
			all[j] = c.typeOf(expr)
		}
	}
	return slot(all, values, i)
}

// intoArguments reports whether expr goes into a carrying parameter. A generic function is judged by its own
// parameters, since a type parameter takes any value; a conversion keeps no type.
func (c *checker) intoArguments(call *ast.CallExpr, expr ast.Expr) bool {
	var sig *types.Signature
	if fn, ok := typeutil.Callee(c.pass.TypesInfo, call).(*types.Func); ok {
		sig = fn.Origin().Signature()
	} else if tv := c.pass.TypesInfo.Types[call.Fun]; !tv.IsType() && tv.Type != nil {
		sig, _ = tv.Type.Underlying().(*types.Signature) // a function value, or a builtin as its call specialises it
	}
	if sig == nil {
		return false
	}
	params := make([]types.Type, sig.Params().Len())
	for j := range params {
		params[j] = sig.Params().At(j).Type()
	}
	if sig.Variadic() && !call.Ellipsis.IsValid() {
		last := params[len(params)-1].Underlying().(*types.Slice).Elem()
		params = params[:len(params)-1]
		for len(params) < len(call.Args) {
			params = append(params, last)
		}
	}
	return c.into(expr, slot(params, len(call.Args), slices.Index(call.Args, expr)))
}

// results are the results of the function that encloses the innermost node of stack.
func (c *checker) results(stack []ast.Node) *types.Tuple {
	for i := len(stack) - 1; i >= 0; i-- {
		switch fn := stack[i].(type) {
		case *ast.FuncLit:
			if sig, ok := c.typeOf(fn).(*types.Signature); ok {
				return sig.Results()
			}
			return nil
		case *ast.FuncDecl:
			if obj, ok := c.pass.TypesInfo.Defs[fn.Name].(*types.Func); ok {
				return obj.Signature().Results()
			}
			return nil
		}
	}
	return nil
}

// element is the type of the slot element i of lit fills: a struct field, by name or position, or a map's key or
// value, or a slice's or array's element.
func (c *checker) element(lit *ast.CompositeLit, i int, key bool) types.Type {
	t := c.typeOf(lit).Underlying()
	if ptr, ok := t.(*types.Pointer); ok {
		t = ptr.Elem().Underlying()
	}
	if i < 0 {
		return nil
	}
	switch t := t.(type) {
	case *types.Struct:
		if kv, ok := lit.Elts[i].(*ast.KeyValueExpr); ok {
			if name, ok := kv.Key.(*ast.Ident); ok && !key {
				return c.typeOf(name)
			}
			return nil
		}
		if i < t.NumFields() {
			return t.Field(i).Type()
		}
	case *types.Map:
		if key {
			return t.Key()
		}
		return t.Elem()
	case *types.Slice:
		return t.Elem()
	case *types.Array:
		return t.Elem()
	}
	return nil
}
