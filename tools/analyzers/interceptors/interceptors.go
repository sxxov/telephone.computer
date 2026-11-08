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

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/slots"
)

// Analyzer reports reads of a Connect message through connect's interceptor types.
var Analyzer = &analysis.Analyzer{
	Name: "interceptors",
	Doc:  "reports code that reads a Connect message through an interceptor type: an interceptor reads only metadata",
	Run:  run,
}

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
		if scope.GeneratedFile(pass, file) || scope.TestFile(pass, file) {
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
	if !ok || named.Obj().Pkg() == nil || named.Obj().Pkg().Path() != scope.Connect {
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
	case *types.Pointer, *types.Slice, *types.Array, *types.Chan, *types.Map:
		return slices.ContainsFunc(scope.Elements(t), c.carries)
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
// this rule judges it again: in a carrying slot (tools/internal/slots), under a selector, index or dereference whose
// result is judged in turn, compared, or discarded. A conversion keeps no type, so a conversion's operand is not kept.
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
		if parent.Chan == expr {
			return true
		}
	case *ast.CallExpr:
		if parent.Fun == expr {
			return true
		}
	case *ast.AssignStmt:
		if !slices.Contains(parent.Rhs, expr) {
			return true // assigned to
		}
	}
	places, ok := slots.Of(c.pass.TypesInfo, expr, stack)
	if !ok {
		return false
	}
	for _, place := range places {
		if place.To != nil && c.carries(place.From) && !c.carries(place.To) {
			return false
		}
	}
	return true
}
