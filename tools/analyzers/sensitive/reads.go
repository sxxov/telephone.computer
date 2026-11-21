package sensitive

import (
	"go/ast"
	"go/types"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// What the flow rule (flow.go) reads of a type or a function: which values hold text and which functions reveal.

// typeName is the full name (names.Full) of the named type t stands for, through an alias and a pointer, or "".
func typeName(t types.Type) string {
	if n := names.Named(t); n != nil {
		return names.Full(n.Obj())
	}
	return ""
}

// root is the local variable an expression names, through fields, elements, dereferences and address-taking, or nil:
// for a package variable, and for _.
func root(info *types.Info, x ast.Expr) *types.Var {
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		if v, ok := info.ObjectOf(x).(*types.Var); ok && !v.IsField() && (v.Pkg() == nil || v.Parent() != v.Pkg().Scope()) {
			return v
		}
	case *ast.SelectorExpr:
		if _, ok := info.Selections[x]; ok {
			return root(info, x.X)
		}
	case *ast.IndexExpr:
		return root(info, x.X)
	case *ast.SliceExpr:
		return root(info, x.X)
	case *ast.StarExpr:
		return root(info, x.X)
	case *ast.UnaryExpr:
		return root(info, x.X)
	}
	return nil
}

// reveal marks what a Reveal function the package may call returns. Unauthorized calls are reported separately.
func (f *flow) reveal(fn *types.Func) mark {
	if fn == nil || fn.Pkg() == nil || fn.Pkg().Path() != scope.Sensitive || fn.Signature().Recv() != nil {
		return 0
	}
	reader, ok := readers[fn.Name()]
	if !ok || !scope.Under(f.pass.Pkg.Path(), reader.packages...) {
		return 0
	}
	return reader.holds
}

// text says a value of type t may hold text: a string, a byte or a rune, an interface, or a value that holds one, in
// what scope.Elements finds of t, through named types and type parameters.
func text(t types.Type, seen map[types.Type]bool) bool {
	for _, held := range scope.Elements(t) {
		if seen[held] {
			continue
		}
		seen[held] = true
		switch u := held.(type) {
		case *types.Basic:
			if !names.Number(u) && !names.Boolean(u) && u.Kind() != types.UnsafePointer {
				return true
			}
		case *types.Interface:
			return true
		case *types.Struct:
			for field := range u.Fields() {
				if text(field.Type(), seen) {
					return true
				}
			}
		default: // a named type or a type parameter, through what it stands for
			if text(held.Underlying(), seen) {
				return true
			}
		}
	}
	return false
}
