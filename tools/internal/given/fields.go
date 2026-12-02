package given

import (
	"go/ast"
	"go/token"
	"go/types"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/slots"
)

// openAssignedFields checks the types a declaration or assignment transfers, including each tuple result.
func (x *Index) openAssignedFields(exprs []ast.Expr, parent ast.Node) {
	for _, expr := range exprs {
		t := x.info.TypeOf(expr)
		if _, tuple := t.(*types.Tuple); !tuple && unwrapStruct(t) == nil {
			continue
		}
		places, _ := slots.Find(x.info, expr, []ast.Node{parent})
		for _, place := range places {
			x.openStructFields(place)
		}
	}
}

// openStructFields marks fields the index cannot follow by name across a change of struct type.
func (x *Index) openStructFields(place slots.Slot) {
	from, to := unwrapStruct(place.From), unwrapStruct(place.To)
	if from == nil || to == nil || types.Identical(from, to) {
		return
	}
	for field := range to.Underlying().(*types.Struct).Fields() {
		if field.Pkg() == x.pkg {
			x.open[field.Origin()] = true
		}
	}
}

// unwrapStruct returns the struct type held directly or through a pointer.
func unwrapStruct(t types.Type) types.Type {
	if t == nil {
		return nil
	}
	if ptr, ok := t.Underlying().(*types.Pointer); ok {
		t = ptr.Elem()
	}
	if _, ok := t.Underlying().(*types.Struct); ok {
		return t
	}
	return nil
}

// What runs a function the package writes into a field of its own: a call through the field, when the index sees
// every write into it (followFields).

// followFields notes the fields whose calls Followed follows, so that every write into one is in view: an unexported
// function-typed field of the package's struct, not open, used in the index's files only as its calls' function, a
// write's target or a side of a comparison with nil, whose every value names one of the package's declared functions
// or methods. The rest's calls run what the index does not show.
func (x *Index) followFields() {
	uses := map[*ast.Ident]bool{} // the field's uses that are its calls' function, a write's target or nil's peer
	for _, file := range x.files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.BinaryExpr:
				if node.Op == token.EQL || node.Op == token.NEQ {
					if x.info.Types[node.Y].IsNil() {
						uses[names.FindIdent(node.X)] = true
					} else if x.info.Types[node.X].IsNil() {
						uses[names.FindIdent(node.Y)] = true
					}
				}
			case *ast.KeyValueExpr:
				if id, ok := node.Key.(*ast.Ident); ok {
					uses[id] = true
				}
			case *ast.AssignStmt:
				if node.Tok == token.ASSIGN {
					for _, lhs := range node.Lhs {
						if sel, ok := ast.Unparen(lhs).(*ast.SelectorExpr); ok {
							uses[sel.Sel] = true
						}
					}
				}
			case *ast.Ident:
				if x.called[node] {
					uses[node] = true
				}
			}
			return true
		})
	}
	for v, values := range x.values {
		_, isFunc := v.Type().Underlying().(*types.Signature)
		if !v.IsField() || !isFunc || x.IsOpened(v) || len(values) == 0 {
			continue
		}
		x.fields[v] = true
		for _, value := range values {
			if value.result >= 0 || x.findDecl(value.expr) == nil {
				delete(x.fields, v)
				break
			}
		}
	}
	for _, file := range x.files {
		ast.Inspect(file, func(node ast.Node) bool {
			if id, ok := node.(*ast.Ident); ok && !uses[id] {
				if v, isVar := x.info.Uses[id].(*types.Var); isVar {
					delete(x.fields, v.Origin())
				}
			}
			return true
		})
	}
	for v := range x.fields {
		for _, value := range x.values[v] {
			x.followed[v] = append(x.followed[v], x.findDecl(value.expr))
		}
	}
}

// findDecl returns the declaration of the package's function or method expr names as a value, or nil.
func (x *Index) findDecl(expr ast.Expr) *ast.FuncDecl {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
	case *ast.SelectorExpr:
		if sel := x.info.Selections[expr]; sel != nil && sel.Kind() != types.MethodVal {
			return nil
		}
	default:
		return nil
	}
	fn, ok := x.info.Uses[names.FindIdent(expr)].(*types.Func)
	if !ok || fn.Pkg() != x.pkg {
		return nil
	}
	return x.findCodeDeclaration(fn)
}

// noteFieldValue notes the function v names, when it is one, as written into field.
func (x *Index) noteFieldValue(field *types.Var, v value) {
	if v.result < 0 && x.findDecl(v.expr) != nil {
		x.fieldOf[names.FindIdent(v.expr)] = field
	}
}
