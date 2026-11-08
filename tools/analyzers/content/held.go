package content

import (
	"go/ast"
	"go/types"

	"google.golang.org/protobuf/reflect/protoreflect"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// What a sink's or a writer's argument holds of a content or secret field, anywhere in it (checkCall in content.go).

// held finds what x holds of a content or secret field, anywhere in it: a read of one, a local variable given one
// (local), or a message that holds one, whole. It calls found with each, and looks no deeper there; a whole message
// whose type does not say what it holds (opaque) is found whole with a nil fd. It looks into a method's receiver, but
// a generated or an opaque message's, and into what a function literal called in place returns. A fact (a bool or a
// number, such as a length or a comparison), another function literal, another sink's call (checked as its own) and
// what a selector reads a field from are not looked into.
func (c *checker) held(x ast.Expr, found func(at ast.Expr, fd protoreflect.FieldDescriptor, whole bool)) {
	info := c.pass.TypesInfo
	ast.Inspect(x, func(node ast.Node) bool {
		x, ok := node.(ast.Expr)
		if t := info.TypeOf(x); !ok || info.Types[x].IsType() || names.Boolean(t) || names.Number(t) {
			return false
		}
		if fd := c.carriesType(info.TypeOf(x)); fd != nil {
			found(x, fd, true)
			return false
		}
		if opaqueIn(info.TypeOf(x)) != nil {
			found(x, nil, true)
			return false
		}
		switch x := x.(type) {
		case *ast.FuncLit:
			return false
		case *ast.CallExpr:
			if lit, ok := ast.Unparen(x.Fun).(*ast.FuncLit); ok {
				for _, result := range returned(lit) {
					c.held(result, found)
				}
			}
			return scope.Sink(c.pass.TypesInfo, x) == ""
		case *ast.SelectorExpr:
			if fd := c.selected(x); fd != nil {
				found(x, fd, false)
			}
			return c.descends(x)
		case *ast.Ident:
			if fd := c.local(x); fd != nil {
				found(x, fd, false)
			}
		}
		return true
	})
}

// descends reports whether held looks into what sel selects from: a method value's receiver, but a generated or an
// opaque message's; a field is a member of what it selects from, which it does not pass.
func (c *checker) descends(sel *ast.SelectorExpr) bool {
	s := c.pass.TypesInfo.Selections[sel]
	return s == nil || s.Kind() == types.MethodVal && c.message(names.Named(s.Recv())) == nil && !opaque(s.Recv())
}

// returned are the results lit's returns give, but those of the literals inside it.
func returned(lit *ast.FuncLit) []ast.Expr {
	var results []ast.Expr
	ast.Inspect(lit.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			return false
		case *ast.ReturnStmt:
			results = append(results, node.Results...)
		}
		return true
	})
	return results
}

// local is the content or secret field code here may read (refused says which it may not, and reports where it is
// read) that id, a function's variable, is given, as the core may its own requests', or nil: through any expression
// that holds one (held), through other variables and writes into part of one, and as a range's values over one, by
// a walk over what the package gives its values (tools/internal/given). An open variable's values the package does
// not show are trusted. Passed to a sink, each prints the field.
func (c *checker) local(id *ast.Ident) protoreflect.FieldDescriptor {
	v, ok := c.pass.TypesInfo.Uses[id].(*types.Var)
	if !ok || v.IsField() || v.Pkg() == nil || v.Parent() == v.Pkg().Scope() {
		return nil
	}
	if read, ok := c.walk.Untrusted(id).(*ast.SelectorExpr); ok {
		return c.selected(read)
	}
	return nil
}

// through names what the walk follows x through, as held looks into it: nothing of a type, a fact, a message whole
// (which held finds where it is passed), a function literal, a field read of no content field and a sink's call; a
// variable and a content field's read are the walk's.
func (c *checker) through(x ast.Expr) ([]ast.Expr, bool) {
	info := c.pass.TypesInfo
	t := info.TypeOf(x)
	if info.Types[x].IsType() || names.Boolean(t) || names.Number(t) || t != nil && c.carriesType(t) != nil ||
		opaqueIn(t) != nil {
		return nil, true
	}
	switch x := x.(type) {
	case *ast.Ident:
		return nil, false
	case *ast.FuncLit:
		return nil, true
	case *ast.SelectorExpr:
		if c.selected(x) != nil {
			return nil, false
		}
		if !c.descends(x) {
			return nil, true
		}
	case *ast.CallExpr:
		var operands []ast.Expr
		if lit, ok := ast.Unparen(x.Fun).(*ast.FuncLit); ok {
			operands = returned(lit)
		}
		if scope.Sink(info, x) != "" {
			return operands, true
		}
		return append(operands, children(x)...), true
	}
	return children(x), true
}

// plain reports whether x, a leaf of the walk, holds no field code here may read: it is no read of one, or one code
// here may not make, which is reported where it is made.
func (c *checker) plain(x ast.Expr) bool {
	sel, ok := x.(*ast.SelectorExpr)
	if !ok {
		return true
	}
	fd := c.selected(sel)
	return fd == nil || c.refused(fd)
}

// children are the expressions directly inside x.
func children(x ast.Expr) []ast.Expr {
	var inside []ast.Expr
	ast.Inspect(x, func(node ast.Node) bool {
		if node == x {
			return true
		}
		if expr, ok := node.(ast.Expr); ok {
			inside = append(inside, expr)
		}
		return false
	})
	return inside
}
