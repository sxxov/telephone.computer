// Package names says what the syntax and the types an analyzer or audit metric sees name: the identifier an
// expression names, an object's full name, the named type a type stands for, and whether a type is a bool or a number.
package names

import (
	"go/ast"
	"go/types"
)

// Ident is the identifier an expression names, through parentheses, a selector (a package qualifier, a field or a
// method) and a generic function's instantiation, or nil. For a call, it is the identifier of the function it calls.
func Ident(expr ast.Expr) *ast.Ident {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		return expr
	case *ast.SelectorExpr:
		return expr.Sel
	case *ast.IndexExpr:
		return Ident(expr.X)
	case *ast.IndexListExpr:
		return Ident(expr.X)
	}
	return nil
}

// Full is the full name of a function, such as os.Getenv or (*os.File).Name, of a package-level variable, such as
// net/http.DefaultClient, or of a package-level type, such as net/http.Client, or "" for any other object and for none.
func Full(obj types.Object) string {
	switch obj := obj.(type) {
	case *types.Func:
		if obj != nil {
			return obj.FullName()
		}
	case *types.Var:
		if obj != nil {
			return packageLevel(obj)
		}
	case *types.TypeName:
		if obj != nil {
			return packageLevel(obj)
		}
	}
	return ""
}

// packageLevel is obj's package path and name when a package declares it, or "".
func packageLevel(obj types.Object) string {
	if obj.Pkg() == nil || obj.Parent() != obj.Pkg().Scope() {
		return ""
	}
	return obj.Pkg().Path() + "." + obj.Name()
}

// Named is the named type t stands for, through an alias and a pointer, or nil.
func Named(t types.Type) *types.Named {
	if ptr, ok := types.Unalias(t).(*types.Pointer); ok {
		t = ptr.Elem()
	}
	named, _ := types.Unalias(t).(*types.Named)
	return named
}

// Boolean says a value of type t is a bool, through its underlying type: a fact, such as a comparison, which holds
// nothing of what it was made from. False for a nil t.
func Boolean(t types.Type) bool {
	basic, ok := underlying(t)
	return ok && basic.Info()&types.IsBoolean != 0
}

// Number says a value of type t is a number, through its underlying type, but not a byte or a rune, which may be a
// character: a count, a length or an index. False for a nil t.
func Number(t types.Type) bool {
	basic, ok := underlying(t)
	return ok && basic.Info()&types.IsNumeric != 0 && basic.Kind() != types.Byte && basic.Kind() != types.Rune
}

func underlying(t types.Type) (*types.Basic, bool) {
	if t == nil {
		return nil, false
	}
	basic, ok := t.Underlying().(*types.Basic)
	return basic, ok
}
