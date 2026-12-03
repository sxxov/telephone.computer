// Package slots says what type the place a value goes gives it: the parameter a call's argument fills, the variable
// an assignment's or a declaration's value does, the result a return's does, the field, element or key a literal's
// does, the key a map's index does, and the element a sent value does. An analyzer that judges a value by where it
// goes asks it, rather than working it out again.
package slots

import (
	"go/ast"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// Slot is one part of a value, of type From, and the type To of the place it goes; To is nil where the part is
// discarded, as by the blank identifier.
type Slot struct{ From, To types.Type }

// Find returns the slots expr fills in its parent, the innermost node of stack: one for each part of its value, since a
// call that gives several results gives each its own place. It returns false when the parent gives expr no place of
// a type (expr is no argument, value, result, element, map key or sent value) or when its parts and the places do not
// match one to one. A generic function's argument fills the function's own parameter, whose type parameter takes any
// value; a conversion makes a new value, so its operand fills no place.
func Find(info *types.Info, expr ast.Expr, stack []ast.Node) ([]Slot, bool) {
	to := listPlaces(info, expr, stack)
	parts := []types.Type{findType(info, expr)}
	if tuple, ok := parts[0].(*types.Tuple); ok {
		parts = parts[:0]
		for v := range tuple.Variables() {
			parts = append(parts, v.Type())
		}
	}
	if to == nil || len(parts) != len(to) {
		return nil, false
	}
	slots := make([]Slot, len(parts))
	for i := range parts {
		slots[i] = Slot{From: parts[i], To: to[i]}
	}
	return slots, true
}

// listPlaces returns the types of the places expr fills in its parent, the innermost node of stack, or nil when the
// parent gives it none.
func listPlaces(info *types.Info, expr ast.Expr, stack []ast.Node) []types.Type {
	if len(stack) == 0 {
		return nil
	}
	switch parent := stack[len(stack)-1].(type) {
	case *ast.SendStmt:
		if ch, ok := unwrapContainer(findType(info, parent.Chan)).(*types.Chan); ok && parent.Value == expr {
			return []types.Type{ch.Elem()}
		}
	case *ast.IndexExpr: // a map's key; a slice's, an array's or a string's index is no place
		if m, ok := unwrapContainer(findType(info, parent.X)).(*types.Map); ok && parent.Index == expr {
			return []types.Type{m.Key()}
		}
	case *ast.CallExpr:
		return listArguments(info, parent, expr)
	case *ast.AssignStmt:
		i := slices.Index(parent.Rhs, expr)
		if i < 0 {
			return nil // assigned to
		}
		all := make([]types.Type, len(parent.Lhs))
		for j, lhs := range parent.Lhs {
			if id, ok := lhs.(*ast.Ident); !ok || id.Name != "_" {
				all[j] = findType(info, lhs)
			}
		}
		return narrowPlaces(all, len(parent.Rhs), i)
	case *ast.ValueSpec:
		i := slices.Index(parent.Values, expr)
		if i < 0 {
			return nil
		}
		all := make([]types.Type, len(parent.Names))
		for j, name := range parent.Names {
			switch {
			case name.Name == "_":
			case parent.Type != nil:
				all[j] = findType(info, parent.Type)
			default:
				all[j] = findType(info, name)
			}
		}
		return narrowPlaces(all, len(parent.Values), i)
	case *ast.ReturnStmt:
		if results := FindResults(info, stack); results != nil {
			all := make([]types.Type, results.Len())
			for j := range all {
				all[j] = results.At(j).Type()
			}
			return narrowPlaces(all, len(parent.Results), slices.Index(parent.Results, expr))
		}
	case *ast.CompositeLit:
		if place := findElement(info, parent, slices.Index(parent.Elts, expr), false); place != nil {
			return []types.Type{place}
		}
	case *ast.KeyValueExpr:
		if len(stack) < 2 {
			return nil
		}
		if lit, ok := stack[len(stack)-2].(*ast.CompositeLit); ok {
			place := findElement(info, lit, slices.Index(lit.Elts, ast.Expr(parent)), parent.Key == expr)
			if place != nil {
				return []types.Type{place}
			}
		}
	}
	return nil
}

// unwrapContainer uses the underlying type of the only term when t is a single-term type parameter.
func unwrapContainer(t types.Type) types.Type {
	if param, ok := types.Unalias(t).(*types.TypeParam); ok {
		if terms := names.ListTerms(param.Constraint()); len(terms) == 1 {
			return terms[0].Underlying()
		}
	}
	return t.Underlying()
}

func findType(info *types.Info, expr ast.Expr) types.Type {
	if t := info.TypeOf(expr); t != nil {
		return t
	}
	return types.Typ[types.Invalid]
}

// narrowPlaces narrows the places a list of values fills to those value i fills: all of them when one value fills
// several.
func narrowPlaces(places []types.Type, values, i int) []types.Type {
	switch {
	case values == 1:
		return places
	case values == len(places) && i >= 0 && i < len(places):
		return places[i : i+1]
	}
	return nil
}

// listArguments returns the places expr, an argument of call, fills: its parameter's, a variadic parameter's element
// each.
func listArguments(info *types.Info, call *ast.CallExpr, expr ast.Expr) []types.Type {
	var sig *types.Signature
	if fn, ok := typeutil.Callee(info, call).(*types.Func); ok {
		sig = fn.Origin().Signature()
	} else if tv := info.Types[call.Fun]; !tv.IsType() && tv.Type != nil {
		sig, _ = tv.Type.Underlying().(*types.Signature) // a function value, or a builtin as its call specialises it
	}
	i := slices.Index(call.Args, expr)
	if sig == nil || i < 0 {
		return nil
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
	return narrowPlaces(params, len(call.Args), i)
}

// FindResults returns the results of the function that encloses the innermost node of stack, or nil.
func FindResults(info *types.Info, stack []ast.Node) *types.Tuple {
	for i := len(stack) - 1; i >= 0; i-- {
		switch fn := stack[i].(type) {
		case *ast.FuncLit:
			if sig, ok := findType(info, fn).(*types.Signature); ok {
				return sig.Results()
			}
			return nil
		case *ast.FuncDecl:
			if obj, ok := info.Defs[fn.Name].(*types.Func); ok {
				return obj.Signature().Results()
			}
			return nil
		}
	}
	return nil
}

// findElement returns the place element i of lit fills: a struct's field, by name or position, a map's key or value, or
// a slice's or an array's element; a field's name, which is no value, fills none.
func findElement(info *types.Info, lit *ast.CompositeLit, i int, key bool) types.Type {
	t := findType(info, lit).Underlying()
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
				return findType(info, name)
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
