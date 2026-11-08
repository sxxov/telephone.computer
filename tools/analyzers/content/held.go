package content

import (
	"go/ast"
	"go/types"

	"google.golang.org/protobuf/reflect/protoreflect"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// What a sink's or a writer's argument holds of a content or secret field, anywhere in it (checkCall in content.go).

// held finds what x holds of a content or secret field, anywhere in it: a read of one, a local variable assigned one
// (locals), or a message that holds one, whole. It calls found with each, and looks no deeper there; a whole message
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
				c.returned(lit, found)
			}
			return scope.Sink(c.pass.TypesInfo, x) == ""
		case *ast.SelectorExpr:
			if fd := c.selected(x); fd != nil {
				found(x, fd, false)
			}
			sel := info.Selections[x] // a field is a member of what it selects from, which it does not pass
			return sel == nil || sel.Kind() == types.MethodVal && c.message(names.Named(sel.Recv())) == nil &&
				!opaque(sel.Recv())
		case *ast.Ident:
			if v, ok := info.Uses[x].(*types.Var); ok && c.locals[v] != nil {
				found(x, c.locals[v], false)
			}
		}
		return true
	})
}

// returned finds, as held does, what lit's returns hold, but those of the literals inside it.
func (c *checker) returned(lit *ast.FuncLit, found func(at ast.Expr, fd protoreflect.FieldDescriptor, whole bool)) {
	ast.Inspect(lit.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			return false
		case *ast.ReturnStmt:
			for _, result := range node.Results {
				c.held(result, found)
			}
		}
		return true
	})
}

// follow finds the local variables assigned a content or secret field that code here may read (refused says which it
// may not), as the core may its own requests': through any expression that holds one (held), through each other, and
// as a range's values over one, and keys over a map. Passed to a sink, each prints the field.
func (c *checker) follow(files []*ast.File) {
	info := c.pass.TypesInfo
	assign := func(lhs, rhs ast.Expr) bool {
		id, ok := ast.Unparen(lhs).(*ast.Ident)
		if !ok {
			return false
		}
		v, ok := info.ObjectOf(id).(*types.Var)
		if !ok || c.locals[v] != nil || v.Pkg() == nil || v.Parent() == v.Pkg().Scope() {
			return false
		}
		c.held(rhs, func(_ ast.Expr, fd protoreflect.FieldDescriptor, whole bool) {
			if !whole && !c.refused(fd) && c.locals[v] == nil { // a refused read is reported where it is made
				c.locals[v] = fd
			}
		})
		return c.locals[v] != nil
	}
	for changed := true; changed; {
		changed = false
		for _, file := range files {
			ast.Inspect(file, func(node ast.Node) bool {
				switch node := node.(type) {
				case *ast.AssignStmt:
					for i, lhs := range node.Lhs {
						changed = assign(lhs, node.Rhs[min(i, len(node.Rhs)-1)]) || changed
					}
				case *ast.ValueSpec:
					for i, name := range node.Names {
						if len(node.Values) > 0 {
							changed = assign(name, node.Values[min(i, len(node.Values)-1)]) || changed
						}
					}
				case *ast.RangeStmt:
					if _, isMap := info.TypeOf(node.X).Underlying().(*types.Map); isMap && node.Key != nil {
						changed = assign(node.Key, node.X) || changed
					}
					if node.Value != nil {
						changed = assign(node.Value, node.X) || changed
					}
				}
				return true
			})
		}
	}
}
