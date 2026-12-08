// Package names says what the syntax and the types an analyzer or audit metric sees name: the identifier an
// expression names, the name a file gives an import, an object's full name, the named type a type stands for, the type
// a type parameter acts as, and whether a type is a bool or a number.
package names

import (
	"go/ast"
	"go/types"
	"path"
	"strconv"
)

// ListTerms returns the type terms a constraint names, through unions and embedded interfaces.
func ListTerms(constraint types.Type) []types.Type {
	face, ok := constraint.Underlying().(*types.Interface)
	if !ok {
		return []types.Type{constraint}
	}
	var all []types.Type
	for embedded := range face.EmbeddedTypes() {
		if union, ok := embedded.(*types.Union); ok {
			for term := range union.Terms() {
				all = append(all, ListTerms(term.Type())...)
			}
			continue
		}
		all = append(all, ListTerms(embedded)...)
	}
	return all
}

// FindCoreType returns the type t stands for wherever it is used: its underlying type, or for a type parameter whose
// constraint names one term, as ~map[K]V does, that term's, which a lookup, a send or an index on it acts on.
func FindCoreType(t types.Type) types.Type {
	if param, ok := types.Unalias(t).(*types.TypeParam); ok {
		if terms := ListTerms(param.Constraint()); len(terms) == 1 {
			return terms[0].Underlying()
		}
	}
	return t.Underlying()
}

// FindBinding returns the name file gives the package at importPath, the path's last element when the import names
// none, or dot when it imports it with a dot; "" and false when file does not import it, or imports it blank.
func FindBinding(file *ast.File, importPath string) (local string, dot bool) {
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

// FindIdent returns the identifier an expression names, through parentheses, a selector (a package qualifier, a field
// or a method) and a generic function's instantiation, or nil. For a call, it is the identifier of the function it
// calls.
func FindIdent(expr ast.Expr) *ast.Ident {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		return expr
	case *ast.SelectorExpr:
		return expr.Sel
	case *ast.IndexExpr:
		return FindIdent(expr.X)
	case *ast.IndexListExpr:
		return FindIdent(expr.X)
	}
	return nil
}

// FormatFull returns the full name of a function, such as os.Getenv or (*os.File).Name, of a package-level variable,
// such as net/http.DefaultClient, or constant, such as syscall.Stderr, of a package-level type, such as
// net/http.Client, or of a field of a package-level struct type, such as net/http.Response.Body, or "" for any other
// object and for none.
func FormatFull(obj types.Object) string {
	switch obj := obj.(type) {
	case *types.Func:
		if obj != nil {
			return obj.FullName()
		}
	case *types.Var:
		if obj != nil && obj.IsField() {
			return formatField(obj)
		}
		if obj != nil {
			return formatPackageLevel(obj)
		}
	case *types.TypeName:
		if obj != nil {
			return formatPackageLevel(obj)
		}
	case *types.Const:
		if obj != nil {
			return formatPackageLevel(obj)
		}
	}
	return ""
}

// formatPackageLevel returns obj's package path and name when a package declares it, or "".
func formatPackageLevel(obj types.Object) string {
	if obj.Pkg() == nil || obj.Parent() != obj.Pkg().Scope() {
		return ""
	}
	return obj.Pkg().Path() + "." + obj.Name()
}

// formatField returns the full name of the package-level struct type that declares a field, through its origin when an
// instantiation's, a dot and the field's name, or "" when no such type does. A type defined from another (type B T)
// shares its struct, so the declaring one is the last whose name comes before the field.
func formatField(obj *types.Var) string {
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
	return formatPackageLevel(owner) + "." + obj.Name()
}

// FindNamed returns the named type t stands for, through an alias and a pointer, or nil.
func FindNamed(t types.Type) *types.Named {
	if ptr, ok := types.Unalias(t).(*types.Pointer); ok {
		t = ptr.Elem()
	}
	named, _ := types.Unalias(t).(*types.Named)
	return named
}

// IsBoolean says a value of type t is a bool, through its underlying type: a fact, such as a comparison, which holds
// nothing of what it was made from. False for a nil t.
func IsBoolean(t types.Type) bool {
	basic, ok := findBasic(t)
	return ok && basic.Info()&types.IsBoolean != 0
}

// IsNumber says a value of type t is a number, through its underlying type, but not a byte or a rune, which may be a
// character: a count, a length or an index. False for a nil t.
func IsNumber(t types.Type) bool {
	basic, ok := findBasic(t)
	return ok && basic.Info()&types.IsNumeric != 0 && basic.Kind() != types.Byte && basic.Kind() != types.Rune
}

func findBasic(t types.Type) (*types.Basic, bool) {
	if t == nil {
		return nil, false
	}
	basic, ok := t.Underlying().(*types.Basic)
	return basic, ok
}
