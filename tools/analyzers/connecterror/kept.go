package connecterror

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// onces are sync's functions that run the function they are given once and keep what it returned, which every call
// then shares.
var onces = map[string]bool{"sync.OnceValue": true, "sync.OnceValues": true}

// checkKept reports, in files, a Connect error made where something that may outlive the call that made it is given
// it: a struct's field, or an element of a map, a slice or an array by an index store; and one a once's literal
// makes, anywhere. Every call that returns it would share its headers. A Connect error is made by a call of a
// constructor or of one of made, the package's functions that return one, and is held by a map, slice or array
// literal or an append given one (makes).
func checkKept(pass *analysis.Pass, files []*ast.File, made map[*types.Func]bool) {
	report := func(value ast.Expr, where string) {
		if makes(pass, made, value) {
			pass.Reportf(value.Pos(), "keeps a *connect.Error in %s, which may outlive the call that made it: every "+
				"call that returns it would share its headers; keep a plain sentinel, and wrap it with "+
				"connect.NewError in the call that returns it", where)
		}
	}
	for _, file := range files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CompositeLit:
				t := pass.TypesInfo.TypeOf(node).Underlying()
				if ptr, ok := t.(*types.Pointer); ok { // an element's elided &T
					t = ptr.Elem().Underlying()
				}
				st, ok := t.(*types.Struct)
				for i, elt := range node.Elts {
					switch kv, keyed := elt.(*ast.KeyValueExpr); {
					case !ok:
					case keyed:
						key, _ := kv.Key.(*ast.Ident)
						if field, ok := pass.TypesInfo.Uses[key].(*types.Var); ok {
							report(kv.Value, "the field "+field.Name())
						}
					case i < st.NumFields():
						report(elt, "the field "+st.Field(i).Name())
					}
				}
			case *ast.AssignStmt:
				for i, lhs := range node.Lhs {
					if len(node.Lhs) != len(node.Rhs) {
						break
					}
					switch lhs := ast.Unparen(lhs).(type) {
					case *ast.SelectorExpr: // a field, since what a package's name selects is no selection
						if selection := pass.TypesInfo.Selections[lhs]; selection != nil {
							report(node.Rhs[i], "the field "+selection.Obj().Name())
						}
					case *ast.IndexExpr:
						report(node.Rhs[i], "an element of a map, a slice or an array")
					}
				}
			case *ast.CallExpr:
				if onces[names.Full(typeutil.Callee(pass.TypesInfo, node))] {
					for _, arg := range node.Args {
						if lit, ok := ast.Unparen(arg).(*ast.FuncLit); ok {
							checkOnce(pass, made, lit)
						}
					}
				}
			}
			return true
		})
	}
}

// checkOnce reports each Connect error lit, a once's literal, makes outside the literals inside it: it runs once, and
// every call shares what it returned.
func checkOnce(pass *analysis.Pass, made map[*types.Func]bool, lit *ast.FuncLit) {
	ast.Inspect(lit.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			return false // made when it runs, by the call that runs it
		case *ast.CallExpr:
			shared(pass, made, node)
		}
		return true
	})
}

// shared reports call when it makes a Connect error that every call shares, being run once: a constructor's call, or
// a call of one of made.
func shared(pass *analysis.Pass, made map[*types.Func]bool, call *ast.CallExpr) {
	if fn := maker(pass, made, call); fn != nil {
		name := fn.Name()
		if fn.Pkg() != nil && fn.Pkg().Path() == scope.Connect {
			name = "connect." + name
		}
		pass.Reportf(call.Pos(), "%s here makes one error that every call shares: keep a plain sentinel, and wrap it "+
			"with connect.NewError in the call that returns it", name)
	}
}

// makers finds the package's functions and methods that return a Connect error they make: a return gives what makes
// one.
func makers(pass *analysis.Pass, files []*ast.File) map[*types.Func]bool {
	found := map[*types.Func]bool{}
	for changed := true; changed; {
		changed = false
		for _, file := range files {
			for _, decl := range file.Decls {
				fn, ok := decl.(*ast.FuncDecl)
				if !ok || fn.Body == nil {
					continue
				}
				obj, ok := pass.TypesInfo.Defs[fn.Name].(*types.Func)
				ast.Inspect(fn.Body, func(node ast.Node) bool {
					if ret, isReturn := node.(*ast.ReturnStmt); isReturn && ok && !found[obj] {
						for _, result := range ret.Results {
							if makes(pass, found, result) {
								found[obj], changed = true, true
							}
						}
					}
					_, literal := node.(*ast.FuncLit) // its returns are its own
					return !literal
				})
			}
		}
	}
	return found
}

// makes reports whether expr holds a Connect error it makes: a call of a constructor or of one of made, or a map,
// slice or array literal, or an append, given one.
func makes(pass *analysis.Pass, made map[*types.Func]bool, expr ast.Expr) bool {
	switch x := ast.Unparen(expr).(type) {
	case *ast.CallExpr:
		if b, ok := pass.TypesInfo.Uses[names.Ident(x.Fun)].(*types.Builtin); ok && b.Name() == "append" {
			for _, arg := range x.Args { // the first argument's elements too
				if makes(pass, made, arg) {
					return true
				}
			}
		}
		return maker(pass, made, x) != nil
	case *ast.CompositeLit:
		switch pass.TypesInfo.TypeOf(x).Underlying().(type) {
		case *types.Map, *types.Slice, *types.Array:
			for _, elt := range x.Elts {
				if kv, keyed := elt.(*ast.KeyValueExpr); keyed {
					if makes(pass, made, kv.Key) {
						return true
					}
					elt = kv.Value
				}
				if makes(pass, made, elt) {
					return true
				}
			}
		}
	}
	return false
}

// maker is the constructor, or the one of made, that call calls, or nil.
func maker(pass *analysis.Pass, made map[*types.Func]bool, call *ast.CallExpr) *types.Func {
	if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); ok && (constructors[names.Full(fn)] ||
		made[fn.Origin()]) {
		return fn
	}
	return nil
}
