// Package reach answers where code can call a method a rule refuses. FindMethod resolves it from the package that code
// actually reaches, so a rename fails the rule instead of leaving it to refuse nothing. ListUses finds each place a
// file selects it, gives a generic body a type that has it, or converts a value that has it to a place an assertion
// could call it from. slots answers which type a place gives a value; reach asks it for the conversions.
package reach

import (
	"errors"
	"fmt"
	"go/ast"
	"go/types"
	"iter"
	"slices"

	"telephone.computer/tools/internal/slots"
)

// FindImported returns the package at path among pkg and the packages it imports, directly or not, or nil.
func FindImported(pkg *types.Package, path string) *types.Package {
	seen := map[*types.Package]bool{}
	var find func(*types.Package) *types.Package
	find = func(p *types.Package) *types.Package {
		if p.Path() == path {
			return p
		}
		seen[p] = true
		for _, imported := range p.Imports() {
			if !seen[imported] {
				if found := find(imported); found != nil {
					return found
				}
			}
		}
		return nil
	}
	return find(pkg)
}

// ErrNoMethod ends FindMethod's error when pkg reaches the package but finds no such method there, as after a rename.
var ErrNoMethod = errors.New("rename the rule that refuses it with it, or it refuses nothing")

// FindMethod returns typ's method name in the package at path that pkg reaches through its imports, by its Origin: nil,
// nil when it reaches none; an error, ErrNoMethod, when it does and finds no such method, so a rule fails rather than
// refuse nothing. A method of *typ's counts.
func FindMethod(pkg *types.Package, path, typ, name string) (*types.Func, error) {
	found := FindImported(pkg, path)
	if found == nil {
		return nil, nil
	}
	if named, ok := found.Scope().Lookup(typ).(*types.TypeName); ok {
		obj, _, _ := types.LookupFieldOrMethod(types.NewPointer(named.Type()), false, found, name)
		if fn, ok := obj.(*types.Func); ok {
			return fn.Origin(), nil
		}
	}
	return nil, fmt.Errorf("%s declares no %s.%s: %w", path, typ, name, ErrNoMethod)
}

// Kind is how code can call a refused method.
type Kind int

const (
	// Selected is a selection of the method: a call, a method value or a method expression.
	Selected Kind = iota + 1
	// Instantiated is a type argument whose method set, or its pointer's, has the method: the generic body can call it,
	// on a variable of the type argument's whose address it takes too, as sql.Null[T].Scan scans into &n.V.
	Instantiated
	// Converted is a value whose method set has the method, converted to an interface or a type parameter, from which
	// a type assertion or a generic body can call it. The converted copy has no address, so a method that takes a
	// pointer is out of its reach.
	Converted
)

// A Use is one place code can call a refused method.
type Use struct {
	Kind   Kind
	At     ast.Node    // the selector's name, the instantiated identifier, or the converted expression
	Method *types.Func // the refused method reached, by its Origin
	Type   types.Type  // the type argument or the converted value's type; nil when Selected
	To     types.Type  // the conversion's place; nil unless Converted
}

// ListUses yields each Use in file of any of methods, matched by their Origin: a selection (a call, a method value or a
// method expression, through embedding, on a generic type's instance too), a type argument whose method set or its
// pointer's has one, and a value whose method set has one converted to an interface or a type parameter
// (slots.ListConverted). A converted value's method set is a copy's, so a value of a type whose method takes a pointer
// has none of it.
func ListUses(info *types.Info, file *ast.File, methods ...*types.Func) iter.Seq[Use] {
	return func(yield func(Use) bool) {
		more := true
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			if !more {
				return false
			}
			var found []Use
			if sel, ok := node.(*ast.SelectorExpr); ok {
				if s := info.Selections[sel]; s != nil {
					if fn, ok := s.Obj().(*types.Func); ok && slices.Contains(methods, fn.Origin()) {
						found = append(found, Use{Kind: Selected, At: sel.Sel, Method: fn.Origin()})
					}
				}
			}
			if id, ok := node.(*ast.Ident); ok { // a type argument, which no value shows
				for arg := range info.Instances[id].TypeArgs.Types() {
					if fn := findAmong(arg, true, methods); fn != nil {
						found = append(found, Use{Kind: Instantiated, At: id, Method: fn, Type: arg})
					}
				}
			}
			for _, place := range slots.ListConverted(info, node, stack) {
				if fn := findAmong(place.From, false, methods); fn != nil {
					found = append(found, Use{Kind: Converted, At: node, Method: fn, Type: place.From, To: place.To})
				}
			}
			for _, use := range found {
				if more = yield(use); !more {
					break
				}
			}
			return more
		})
	}
}

// findAmong returns the first of methods in the method set of a value of type t, or nil; when addressable, of a
// variable of type t, whose address code can take, so a method that takes a pointer counts.
func findAmong(t types.Type, addressable bool, methods []*types.Func) *types.Func {
	for _, method := range methods {
		obj, _, _ := types.LookupFieldOrMethod(t, addressable, method.Pkg(), method.Name())
		if fn, ok := obj.(*types.Func); ok && fn.Origin() == method {
			return method
		}
	}
	return nil
}
