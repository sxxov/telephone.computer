// Package nosleep reports sleeps in tests. A sleep guesses how long something takes: it is slow when the guess is long
// and flaky when it is short. A test waits on a channel, a condition or the injected clock instead.
package nosleep

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/analyzers/internal/scope"
)

// Analyzer reports time.Sleep, and a bare receive from time.After or time.Tick, in _test.go files.
var Analyzer = &analysis.Analyzer{
	Name: "nosleep",
	Doc:  "reports sleeps in tests: wait on a channel, a condition or the injected clock",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		if !scope.TestFile(pass, file) {
			continue
		}
		// A receive that is a select case is a deadline on a real wait, not a sleep.
		selectCases := map[ast.Stmt]bool{}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CommClause:
				selectCases[node.Comm] = true
			case *ast.CallExpr:
				if isTimeFunc(pass, node.Fun, "Sleep") {
					pass.Reportf(node.Pos(), "no sleeps in tests: wait on a channel, a condition or the injected clock")
				}
			case *ast.ExprStmt:
				if receive, ok := node.X.(*ast.UnaryExpr); ok && receive.Op == token.ARROW && !selectCases[node] {
					if call, ok := receive.X.(*ast.CallExpr); ok &&
						(isTimeFunc(pass, call.Fun, "After") || isTimeFunc(pass, call.Fun, "Tick")) {
						pass.Reportf(node.Pos(), "no sleeps in tests: a bare receive from a timer is a sleep")
					}
				}
			}
			return true
		})
	}
	return nil, nil
}

// isTimeFunc reports whether fun names the standard library's time.<name>.
func isTimeFunc(pass *analysis.Pass, fun ast.Expr, name string) bool {
	var ident *ast.Ident
	switch fun := fun.(type) {
	case *ast.SelectorExpr:
		ident = fun.Sel
	case *ast.Ident:
		ident = fun
	default:
		return false
	}
	obj, ok := pass.TypesInfo.Uses[ident].(*types.Func)
	return ok && obj.Pkg() != nil && obj.Pkg().Path() == "time" && obj.Name() == name
}
