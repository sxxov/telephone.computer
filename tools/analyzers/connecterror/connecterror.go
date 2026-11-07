// Package connecterror reports a *connect.Error shared between calls. Error.Meta returns the error's own header map,
// which a handler changes in place, and Connect writes those headers on the answer of every call that returns the
// error: on a shared one, headers one call set would reach every other call refused with it. So a refusal that many
// calls share is a plain sentinel error, which each call wraps with connect.NewError where it returns it, and
// errors.Is still finds the sentinel. Connect makes a new *connect.Error for every error it gives a call itself.
package connecterror

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in product code that is no test, a package-level variable whose type, or the type of the value it
// is given, holds a *connect.Error, and a Connect error made as the package initializes, in a package-level
// variable's value outside a function literal.
var Analyzer = &analysis.Analyzer{
	Name: "connecterror",
	Doc: "reports a *connect.Error shared between calls, whose headers would reach every call refused with it: keep " +
		"a plain sentinel, and wrap it with connect.NewError in the call that returns it",
	Run: run,
}

// constructors are connect's functions that make a *connect.Error, by their full names.
var constructors = map[string]bool{
	scope.Connect + ".NewError": true, scope.Connect + ".NewWireError": true, scope.Connect + ".NewNotModifiedError": true,
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) || scope.TestFile(pass, file) {
			continue
		}
		for _, decl := range file.Decls {
			gen, ok := decl.(*ast.GenDecl)
			if !ok || gen.Tok != token.VAR {
				continue
			}
			for _, spec := range gen.Specs {
				check(pass, spec.(*ast.ValueSpec))
			}
		}
	}
	return nil, nil
}

// check reports each of spec's package-level variables whose type holds a *connect.Error, or whose value's own type
// does, as when a helper makes the error and the variable is typed error; and each Connect error its values make
// outside a function literal.
func check(pass *analysis.Pass, spec *ast.ValueSpec) {
	for i, name := range spec.Names {
		given := len(spec.Values) == len(spec.Names) && holdsError(pass.TypesInfo.TypeOf(spec.Values[i]))
		if v, ok := pass.TypesInfo.Defs[name].(*types.Var); ok && (holdsError(v.Type()) || given) {
			pass.Reportf(name.Pos(), "%s holds a *connect.Error that every call shares: keep a plain sentinel, and wrap "+
				"it with connect.NewError in the call that returns it", name.Name)
		}
	}
	for _, value := range spec.Values {
		ast.Inspect(value, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.FuncLit:
				return false // made when it runs, by the call that runs it
			case *ast.CallExpr:
				if fn := typeutil.Callee(pass.TypesInfo, node); constructors[names.Full(fn)] {
					pass.Reportf(node.Pos(), "connect.%s here makes one error that every call shares: keep a plain "+
						"sentinel, and wrap it with connect.NewError in the call that returns it", fn.Name())
				}
			}
			return true
		})
	}
}

// holdsError reports whether a value of type t holds a *connect.Error, directly or through pointers, slices, arrays,
// channels and maps.
func holdsError(t types.Type) bool {
	for _, e := range scope.Elements(t) {
		if named, ok := e.(*types.Named); ok && named.Obj().Pkg() != nil &&
			named.Obj().Pkg().Path() == scope.Connect && named.Obj().Name() == "Error" {
			return true
		}
	}
	return false
}
