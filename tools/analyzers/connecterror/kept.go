package connecterror

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// onces are sync's functions that run the function they are given once and keep what it returned, which every call
// then shares.
var onces = map[string]bool{"sync.OnceValue": true, "sync.OnceValues": true}

// checkKept reports, in files, a Connect error made where a struct's field is given it: a field may outlive the call
// that made the error, and every call that returns it would share its headers. A Connect error is made by a
// constructor's call, or by a call of one of the package's functions that returns one (makers).
func checkKept(pass *analysis.Pass, files []*ast.File) {
	made := makers(pass, files)
	report := func(value ast.Expr, field *types.Var) {
		if field != nil && makes(pass, made, value) {
			pass.Reportf(value.Pos(), "keeps a *connect.Error in the field %s, which may outlive the call that made it: "+
				"every call that returns it would share its headers; keep a plain sentinel, and wrap it with "+
				"connect.NewError in the call that returns it", field.Name())
		}
	}
	for _, file := range files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CompositeLit:
				st, ok := types.Unalias(pass.TypesInfo.TypeOf(node)).Underlying().(*types.Struct)
				for i, elt := range node.Elts {
					switch kv, keyed := elt.(*ast.KeyValueExpr); {
					case !ok:
					case keyed:
						key, _ := kv.Key.(*ast.Ident)
						field, _ := pass.TypesInfo.Uses[key].(*types.Var)
						report(kv.Value, field)
					case i < st.NumFields():
						report(elt, st.Field(i))
					}
				}
			case *ast.AssignStmt:
				for i, lhs := range node.Lhs {
					sel, ok := ast.Unparen(lhs).(*ast.SelectorExpr)
					// a field, since what a package's name selects is no selection
					if selection := pass.TypesInfo.Selections[sel]; ok && selection != nil && len(node.Lhs) == len(node.Rhs) {
						report(node.Rhs[i], selection.Obj().(*types.Var))
					}
				}
			}
			return true
		})
	}
}

// makers finds the package's functions and methods that return a Connect error they make: a return gives a
// constructor's call, or a call of another of them.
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

// makes reports whether expr makes a Connect error: a constructor's call, or a call of one of made.
func makes(pass *analysis.Pass, made map[*types.Func]bool, expr ast.Expr) bool {
	call, ok := ast.Unparen(expr).(*ast.CallExpr)
	if !ok {
		return false
	}
	fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func)
	return ok && (constructors[names.Full(fn)] || made[fn.Origin()])
}
