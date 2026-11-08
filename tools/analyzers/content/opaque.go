package content

import (
	"go/ast"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// opaque reports whether a value of type t is a message whose type the code does not name: an interface or a type
// parameter that only messages satisfy, since it asks for ProtoReflect, as proto.Message does.
func opaque(t types.Type) bool {
	if t == nil || !types.IsInterface(t) {
		return false
	}
	method, _, _ := types.LookupFieldOrMethod(t, false, nil, "ProtoReflect")
	fn, ok := method.(*types.Func)
	if !ok {
		return false
	}
	results := fn.Signature().Results()
	if results.Len() != 1 {
		return false
	}
	named := names.Named(results.At(0).Type())
	return named != nil && named.Obj().Pkg() != nil &&
		named.Obj().Pkg().Path() == "google.golang.org/protobuf/reflect/protoreflect" && named.Obj().Name() == "Message"
}

// track records, over every file before any is checked and in each file's order, each variable that is given what a
// writer wrote out of an opaque message, so a sink finds it wherever the variable goes.
func (c *checker) track(files []*ast.File) {
	for _, file := range files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.AssignStmt:
				c.assign(node.Lhs, node.Rhs)
			case *ast.ValueSpec:
				lhs := make([]ast.Expr, len(node.Names))
				for i, name := range node.Names {
					lhs[i] = name
				}
				c.assign(lhs, node.Values)
			}
			return true
		})
	}
}

// assign records each variable of lhs that rhs gives what a writer wrote out of an opaque message: one value each, or
// a call's first result.
func (c *checker) assign(lhs, rhs []ast.Expr) {
	for i, target := range lhs {
		var value ast.Expr
		switch {
		case len(rhs) == len(lhs):
			value = rhs[i]
		case len(rhs) == 1 && i == 0:
			value = rhs[0]
		default:
			continue
		}
		id, ok := target.(*ast.Ident)
		if !ok {
			continue
		}
		if v, ok := c.pass.TypesInfo.ObjectOf(id).(*types.Var); ok {
			if writer := c.wrote(value); writer != "" {
				c.written[v] = writer
			}
		}
	}
}

// wrote returns the writer that wrote expr out of an opaque message, through conversions such as string(b) and the
// variables its output was assigned to, or "".
func (c *checker) wrote(expr ast.Expr) string {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.CallExpr:
		if tv, ok := c.pass.TypesInfo.Types[expr.Fun]; ok && tv.IsType() && len(expr.Args) == 1 {
			return c.wrote(expr.Args[0])
		}
		fn, ok := typeutil.Callee(c.pass.TypesInfo, expr).(*types.Func)
		if ok && writers[fn.FullName()] && slices.ContainsFunc(expr.Args, func(arg ast.Expr) bool {
			return opaque(c.pass.TypesInfo.TypeOf(arg))
		}) {
			return fn.FullName()
		}
	case *ast.Ident:
		if v, ok := c.pass.TypesInfo.ObjectOf(expr).(*types.Var); ok {
			return c.written[v]
		}
	}
	return ""
}
