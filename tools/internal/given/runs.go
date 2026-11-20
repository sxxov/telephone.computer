package given

import (
	"go/ast"
	"go/types"
	"slices"

	"telephone.computer/tools/internal/names"
)

// What runs a function the package hands to a call: another package's pure function (Pure), which runs it with what
// it was given, or a call of a function-typed parameter whose every run the index shows (Followed).

// pure are the packages whose functions only compute: what one hands back is made of what it was given. A function
// that returns nothing, or takes a writer, does more than compute (Pure).
var pure = []string{
	"bytes", "encoding/base64", "io", "maps", "math", "regexp", "slices", "strconv", "strings", "time", "unicode",
	"unicode/utf16", "unicode/utf8",
}

// computes are other packages' functions that compute alike: a JSON decoder made over a reader decodes what the
// reader holds.
var computes = []string{
	"encoding/json.Marshal", "encoding/json.MarshalIndent", "encoding/json.Valid", "encoding/json.NewDecoder",
	"errors.Is", "errors.Join", "errors.Unwrap",
}

// Pure reports whether fn only computes: a function of a pure package that returns a value and takes no writer, or
// one of computes. A function it takes runs with what it was given (FuncArgs).
func Pure(fn *types.Func) bool {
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
		if writable(t) {
			return false
		}
	}
	return true
}

// writable reports whether a value of type t has a method that writes into it, so a function that takes one may.
func writable(t types.Type) bool {
	for _, name := range []string{"Write", "WriteAt", "WriteString", "WriteByte", "WriteRune"} {
		if obj, _, _ := types.LookupFieldOrMethod(t, true, nil, name); obj != nil {
			if _, ok := obj.(*types.Func); ok {
				return true
			}
		}
	}
	return false
}

// FuncArgs are the functions a call of another package's function is given, to run with what it was given: function
// literals and the package's declared functions. ok says each function it is given is one of these, or another
// package's declared function, which takes nothing of the package's.
func (x *Index) FuncArgs(call *ast.CallExpr) (callees []ast.Node, ok bool) {
	for _, arg := range call.Args {
		if _, isFunc := x.info.TypeOf(arg).Underlying().(*types.Signature); !isFunc {
			continue
		}
		if lit, isLit := ast.Unparen(arg).(*ast.FuncLit); isLit {
			callees = append(callees, lit)
			continue
		}
		fn, isFn := x.info.Uses[names.Ident(arg)].(*types.Func)
		switch {
		case !isFn || fn.Signature().Recv() != nil && fn.Pkg() == x.pkg: // a variable, or a method value
			return nil, false
		case fn.Pkg() == x.pkg && x.decls[fn.Origin()] != nil:
			callees = append(callees, x.decls[fn.Origin()])
		case fn.Pkg() == x.pkg:
			return nil, false
		}
	}
	return callees, true
}

// Followed are the function literals and declarations a call of a function-typed parameter may run, or none: the
// parameter is one of a declared function's, which every value it is given shows (not Opened), used only as the
// function its calls call, and each of its values is a function literal or one of the package's declared functions.
func (x *Index) Followed(call *ast.CallExpr) []ast.Node {
	ident, ok := ast.Unparen(call.Fun).(*ast.Ident)
	if !ok {
		return nil
	}
	v, ok := x.info.Uses[ident].(*types.Var)
	if !ok {
		return nil
	}
	return x.followed[v]
}

// Kept reports whether only calls the index follows run lit: it is a value of a parameter whose calls are Followed.
func (x *Index) Kept(lit *ast.FuncLit) bool { return x.keptLits[lit] }

// follow finds, once the files are recorded, what each followed parameter (Followed) runs, and the literals they keep.
func (x *Index) follow() {
	for id, obj := range x.info.Uses {
		if v, ok := obj.(*types.Var); ok && !x.called[id] {
			x.valuedVars[v] = true
		}
	}
	for v, key := range x.paramOf {
		if _, declared := key.(*types.Func); !declared || !x.closed(v) {
			continue
		}
		var callees []ast.Node
		for _, g := range x.values[v] {
			callee := x.function(g)
			if callee == nil {
				callees = nil
				break
			}
			callees = append(callees, callee)
		}
		if len(callees) == 0 {
			continue
		}
		x.followed[v] = callees
		for _, callee := range callees {
			if lit, ok := callee.(*ast.FuncLit); ok {
				x.keptLits[lit] = true
			}
		}
	}
}

// function is the function literal or the package's declared function v is, or nil.
func (x *Index) function(v value) ast.Node {
	if v.expr == nil || v.result >= 0 {
		return nil
	}
	if lit, ok := ast.Unparen(v.expr).(*ast.FuncLit); ok {
		return lit
	}
	if fn, ok := x.info.Uses[names.Ident(v.expr)].(*types.Func); ok && fn.Pkg() == x.pkg && x.decls[fn.Origin()] != nil {
		return x.decls[fn.Origin()]
	}
	return nil
}

// closed reports whether p, a tracked parameter of a function type, is given only what the package shows, and is used
// only as the function its calls call, so that the index sees every call that runs what it is given.
func (x *Index) closed(p *types.Var) bool {
	_, isFunc := p.Type().Underlying().(*types.Signature)
	return isFunc && !x.Opened(p) && !x.valuedVars[p]
}
