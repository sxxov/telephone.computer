package slots

import (
	"go/ast"
	"go/types"
)

// ListConverted returns the conversions of node, an expression whose parent is the innermost node of stack, to a place
// that takes a value of any type (isAnyValue), from which a type assertion or a generic body reaches the value's
// methods again, or a callee, such as a decoder or database/sql's Rows.Scan, writes through it: given to a place of an
// interface type (Find), or a conversion's operand.
func ListConverted(info *types.Info, node ast.Node, stack []ast.Node) []Slot {
	expr, ok := node.(ast.Expr)
	if !ok || len(stack) == 0 {
		return nil
	}
	places, _ := Find(info, expr, stack)
	if call, ok := stack[len(stack)-1].(*ast.CallExpr); ok {
		if place, ok := ReadConverted(info, call); ok && call.Args[0] == expr {
			places = []Slot{place}
		}
	}
	var conversions []Slot
	for _, place := range places {
		if place.From != nil && place.To != nil && isAnyValue(place.To) {
			conversions = append(conversions, place)
		}
	}
	return conversions
}

// ReadConverted returns the source and destination types when call is a conversion.
func ReadConverted(info *types.Info, call *ast.CallExpr) (Slot, bool) {
	if len(call.Args) == 1 && info.Types[call.Fun].IsType() {
		return Slot{From: info.TypeOf(call.Args[0]), To: info.TypeOf(call.Fun)}, true
	}
	return Slot{}, false
}

// isAnyValue reports whether a place of type t takes a value of any type: an interface, or a type parameter
// constrained only by methods, as by any. One constrained by types, such as maps.Clone's ~map[K]V, takes the shape it
// names.
func isAnyValue(t types.Type) bool {
	if param, ok := t.(*types.TypeParam); ok {
		face, _ := param.Constraint().Underlying().(*types.Interface)
		return face != nil && face.IsMethodSet()
	}
	return types.IsInterface(t)
}
