package refusals

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// onces are sync's functions that run the function they are given once and keep what it returned, which every call
// then shares.
var onces = map[string]bool{"sync.OnceValue": true, "sync.OnceValues": true}

// checkKept reports, in files, a Connect error made where something that may outlive the call that made it is given
// it: a struct's field, or an element of a map, a slice or an array by an index store; and one a once's literal
// makes, anywhere. Every call that returns it would share its headers. walk says what a value holds of one, back
// through what the package gives its values (tools/internal/given): a map, slice or array literal or an append holds
// what it is given (holders), a local, an unexported function's parameter or result and the package's unexported
// field what each is given, and a constructor's call makes one (maker). What the package does not show, such as an
// exported function's parameter, it trusts, as made elsewhere.
func checkKept(pass *analysis.Pass, files []*ast.File, walk *given.Walk) {
	report := func(value ast.Expr, where string) {
		if walk.FindUntrusted(value) != nil {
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
				if onces[names.FormatFull(typeutil.Callee(pass.TypesInfo, node))] {
					for _, arg := range node.Args {
						if lit, ok := ast.Unparen(arg).(*ast.FuncLit); ok {
							checkOnce(pass, walk, lit)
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
func checkOnce(pass *analysis.Pass, walk *given.Walk, lit *ast.FuncLit) {
	ast.Inspect(lit.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			return false // made when it runs, by the call that runs it
		case *ast.CallExpr:
			checkKeptShared(pass, walk, node)
		}
		return true
	})
}

// checkKeptShared reports call when it makes a Connect error that every call shares, being run once: a call of a
// function whose value the walk does not trust, a constructor or one of the package's that returns what one makes.
func checkKeptShared(pass *analysis.Pass, walk *given.Walk, call *ast.CallExpr) {
	fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func)
	if !ok || walk.FindUntrusted(call) == nil {
		return
	}
	name := fn.Name()
	if fn.Pkg() != nil && fn.Pkg().Path() == scope.Connect {
		name = "connect." + name
	}
	pass.Reportf(call.Pos(), "%s here makes one error that every call shares: keep a plain sentinel, and wrap it "+
		"with connect.NewError in the call that returns it", name)
}

// listKeptHolders names what x holds in its place, for the walk to follow: a map's, a slice's or an array's literal's
// keys and elements, append's operands, the first one's elements too, and a conversion's operand, whose headers the
// value it makes still shares.
func listKeptHolders(info *types.Info, x ast.Expr) ([]ast.Expr, bool) {
	switch x := x.(type) {
	case *ast.CallExpr:
		if info.Types[x.Fun].IsType() && len(x.Args) == 1 {
			return x.Args, true
		}
		if b, ok := info.Uses[names.FindIdent(x.Fun)].(*types.Builtin); ok && b.Name() == "append" {
			return x.Args, true
		}
	case *ast.CompositeLit:
		switch info.TypeOf(x).Underlying().(type) {
		case *types.Map, *types.Slice, *types.Array:
			var held []ast.Expr
			for _, elt := range x.Elts {
				if kv, keyed := elt.(*ast.KeyValueExpr); keyed {
					held = append(held, kv.Key, kv.Value)
					continue
				}
				held = append(held, elt)
			}
			return held, true
		}
	}
	return nil, false
}

// findKeptMaker returns the constructor x, a value the walk does not follow, calls, or nil: each of its calls makes a
// Connect error.
func findKeptMaker(info *types.Info, x ast.Expr) *types.Func {
	call, ok := x.(*ast.CallExpr)
	if !ok {
		return nil
	}
	if fn, ok := typeutil.Callee(info, call).(*types.Func); ok && constructors[names.FormatFull(fn)] {
		return fn
	}
	return nil
}
