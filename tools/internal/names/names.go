// Package names says what the syntax and the types an analyzer or audit metric sees name: the identifier an
// expression names, the name a file gives an import, an object's full name, the named type a type stands for, and
// whether a type is a bool or a number.
package names

import (
	"go/ast"
	"go/types"
	"path"
	"strconv"
)

// Terms returns the type terms a constraint names, through unions and embedded interfaces.
func Terms(constraint types.Type) []types.Type {
	face, ok := constraint.Underlying().(*types.Interface)
	if !ok {
		return []types.Type{constraint}
	}
	var all []types.Type
	for embedded := range face.EmbeddedTypes() {
		if union, ok := embedded.(*types.Union); ok {
			for term := range union.Terms() {
				all = append(all, Terms(term.Type())...)
			}
			continue
		}
		all = append(all, Terms(embedded)...)
	}
	return all
}

// Binding returns the name file gives the package at importPath, the path's last element when the import names none,
// or dot when it imports it with a dot; "" and false when file does not import it, or imports it blank.
func Binding(file *ast.File, importPath string) (local string, dot bool) {
	for _, spec := range file.Imports {
		if p, err := strconv.Unquote(spec.Path.Value); err != nil || p != importPath {
			continue
		}
		switch {
		case spec.Name == nil:
			return path.Base(importPath), false
		case spec.Name.Name == ".":
			return "", true
		case spec.Name.Name != "_":
			return spec.Name.Name, false
		}
	}
	return "", false
}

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
// net/http.DefaultClient, or constant, such as syscall.Stderr, of a package-level type, such as net/http.Client, or of a
// field of a package-level struct type, such as net/http.Response.Body, or "" for any other object and for none.
func Full(obj types.Object) string {
	switch obj := obj.(type) {
	case *types.Func:
		if obj != nil {
			return obj.FullName()
		}
	case *types.Var:
		if obj != nil && obj.IsField() {
			return field(obj)
		}
		if obj != nil {
			return packageLevel(obj)
		}
	case *types.TypeName:
		if obj != nil {
			return packageLevel(obj)
		}
	case *types.Const:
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

// field is the full name of the package-level struct type that declares a field, through its origin when an
// instantiation's, a dot and the field's name, or "" when no such type does. A type defined from another (type B T)
// shares its struct, so the declaring one is the last whose name comes before the field.
func field(obj *types.Var) string {
	obj = obj.Origin()
	if obj.Pkg() == nil {
		return ""
	}
	var owner *types.TypeName
	for _, name := range obj.Pkg().Scope().Names() {
		typeName, ok := obj.Pkg().Scope().Lookup(name).(*types.TypeName)
		if !ok || typeName.IsAlias() || typeName.Pos() > obj.Pos() || owner != nil && typeName.Pos() < owner.Pos() {
			continue
		}
		if fields, ok := typeName.Type().Underlying().(*types.Struct); ok {
			for declared := range fields.Fields() {
				if declared == obj {
					owner = typeName
				}
			}
		}
	}
	if owner == nil {
		return ""
	}
	return packageLevel(owner) + "." + obj.Name()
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
