package sensitive

import (
	"go/ast"
	"go/types"
	"slices"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// What the flow rule (flow.go) reads of a type or a function: which values hold text, which functions only compute,
// and which reveal.

// typeName is the package path and name of t's named type, through an alias and a pointer, or "".
func typeName(t types.Type) string {
	if n := names.Named(t); n != nil && n.Obj().Pkg() != nil {
		return n.Obj().Pkg().Path() + "." + n.Obj().Name()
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

// boolean says a value of type t is a bool, which is a fact; number, a number that is neither a byte nor a rune.
func boolean(t types.Type) bool {
	basic, ok := t.Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsBoolean != 0
}

func number(t types.Type) bool {
	basic, ok := t.Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsNumeric != 0 && basic.Kind() != types.Byte && basic.Kind() != types.Rune
}

// isPure says fn only computes: a function of a pure package that returns a value and takes no writer, or one of
// computes. A function it takes is followed (funcArgs).
func isPure(fn *types.Func) bool {
	if slices.Contains(computes, fn.FullName()) {
		return true
	}
	sig := fn.Signature()
	if fn.Pkg() == nil || !slices.Contains(pure, fn.Pkg().Path()) || sig.Results().Len() == 0 {
		return false
	}
	for p := range sig.Params().Variables() {
		t := p.Type()
		if slice, ok := t.(*types.Slice); ok && sig.Variadic() && p == sig.Params().At(sig.Params().Len()-1) {
			t = slice.Elem()
		}
		if writes(t) {
			return false
		}
	}
	return true
}

// writes says a value of type t has a method that writes into it, so a function that takes one may.
func writes(t types.Type) bool {
	for _, name := range []string{"Write", "WriteAt", "WriteString", "WriteByte", "WriteRune"} {
		if obj, _, _ := types.LookupFieldOrMethod(t, true, nil, name); obj != nil {
			if _, ok := obj.(*types.Func); ok {
				return true
			}
		}
	}
	return false
}

// funcArgs are the functions a call of another package's function is given, to run with what it was given: function
// literals and the package's declared functions. ok says each function it is given is one of these, or another
// package's declared function, which takes nothing revealed from the package.
func (f *flow) funcArgs(call *ast.CallExpr) (callees []ast.Node, ok bool) {
	info := f.pass.TypesInfo
	for _, arg := range call.Args {
		if _, isFunc := info.TypeOf(arg).Underlying().(*types.Signature); !isFunc {
			continue
		}
		if lit, isLit := ast.Unparen(arg).(*ast.FuncLit); isLit {
			callees = append(callees, lit)
			continue
		}
		fn, isFn := info.Uses[names.Ident(arg)].(*types.Func)
		switch {
		case !isFn || fn.Signature().Recv() != nil && fn.Pkg() == f.pass.Pkg: // a variable, or a method value
			return nil, false
		case fn.Pkg() == f.pass.Pkg && f.decls[fn.Origin()] != nil:
			callees = append(callees, f.decls[fn.Origin()])
		case fn.Pkg() == f.pass.Pkg:
			return nil, false
		}
	}
	return callees, true
}

// reveals says fn is a Reveal function the package may call (readers): what it returns is where the rule starts. A
// reveal the package may not call is reported as one.
func (f *flow) reveals(fn *types.Func) bool {
	reader, ok := readers[fn.Name()]
	return ok && fn.Pkg() != nil && fn.Pkg().Path() == scope.Sensitive && fn.Signature().Recv() == nil &&
		scope.Under(f.pass.Pkg.Path(), reader.packages...)
}

// into marks what a destination written through x holds, and the fields of the package's structs it holds; a value
// that holds no text, such as a number, holds nothing a decoder wrote.
func (f *flow) into(x ast.Expr, m mark) {
	t := f.pass.TypesInfo.TypeOf(x)
	if m == 0 || !text(t, map[types.Type]bool{}) {
		return
	}
	f.write(x, m, true)
	f.fill(t, m, map[types.Type]bool{})
}

// text says a value of type t may hold text: a string, a byte or a rune, an interface, or a value that holds one.
func text(t types.Type, seen map[types.Type]bool) bool {
	if seen[t] {
		return false
	}
	seen[t] = true
	switch u := t.Underlying().(type) {
	case *types.Basic:
		return !number(u) && u.Info()&types.IsBoolean == 0 && u.Kind() != types.UnsafePointer
	case *types.Pointer:
		return text(u.Elem(), seen)
	case *types.Slice:
		return text(u.Elem(), seen)
	case *types.Array:
		return text(u.Elem(), seen)
	case *types.Chan:
		return text(u.Elem(), seen)
	case *types.Map:
		return text(u.Key(), seen) || text(u.Elem(), seen)
	case *types.Interface:
		return true
	case *types.Struct:
		for field := range u.Fields() {
			if text(field.Type(), seen) {
				return true
			}
		}
	}
	return false
}

// fill marks the package's struct fields that a value of type t holds and that may hold text.
func (f *flow) fill(t types.Type, m mark, seen map[types.Type]bool) {
	if seen[t] {
		return
	}
	seen[t] = true
	switch u := t.Underlying().(type) {
	case *types.Pointer:
		f.fill(u.Elem(), m, seen)
	case *types.Slice:
		f.fill(u.Elem(), m, seen)
	case *types.Array:
		f.fill(u.Elem(), m, seen)
	case *types.Chan:
		f.fill(u.Elem(), m, seen)
	case *types.Map:
		f.fill(u.Key(), m, seen)
		f.fill(u.Elem(), m, seen)
	case *types.Struct:
		for field := range u.Fields() {
			if field.Pkg() == f.pass.Pkg && text(field.Type(), map[types.Type]bool{}) {
				f.markField(field, m)
			}
			f.fill(field.Type(), m, seen)
		}
	}
}
