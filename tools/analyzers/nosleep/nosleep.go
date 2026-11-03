// Package nosleep reports sleeps in tests. A sleep guesses how long something takes: it is slow when the guess is long
// and flaky when it is short. A test waits on a channel or a condition instead, or runs in a synctest bubble, whose
// fake clock is the injected clock: there a sleep advances the clock at once, once every goroutine is blocked.
package nosleep

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports time.Sleep, and a bare receive from time.After or time.Tick, in _test.go files, outside the
// function literal a test passes to synctest.Test.
var Analyzer = &analysis.Analyzer{
	Name: "nosleep",
	Doc:  "reports sleeps in tests outside a synctest bubble: wait on a channel or a condition, or run in synctest.Test",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		if !scope.TestFile(pass, file) {
			continue
		}
		var bubbles []ast.Node
		ast.Inspect(file, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok && isFunc(pass, call.Fun, "testing/synctest", "Test") && len(call.Args) == 2 {
				if body, ok := call.Args[1].(*ast.FuncLit); ok {
					bubbles = append(bubbles, body)
				}
			}
			return true
		})
		inBubble := func(pos token.Pos) bool {
			for _, b := range bubbles {
				if b.Pos() <= pos && pos < b.End() {
					return true
				}
			}
			return false
		}
		// A receive that is a select case is a deadline on a real wait, not a sleep.
		selectCases := map[ast.Stmt]bool{}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CommClause:
				selectCases[node.Comm] = true
			case *ast.CallExpr:
				if isFunc(pass, node.Fun, "time", "Sleep") && !inBubble(node.Pos()) {
					pass.Reportf(node.Pos(), "no sleeps in tests: wait on a channel or a condition, or run in synctest.Test")
				}
			case *ast.ExprStmt:
				if receive, ok := node.X.(*ast.UnaryExpr); ok && receive.Op == token.ARROW && !selectCases[node] &&
					!inBubble(node.Pos()) {
					if call, ok := receive.X.(*ast.CallExpr); ok &&
						(isFunc(pass, call.Fun, "time", "After") || isFunc(pass, call.Fun, "time", "Tick")) {
						pass.Reportf(node.Pos(), "no sleeps in tests: a bare receive from a timer is a sleep")
					}
				}
			}
			return true
		})
	}
	return nil, nil
}

// isFunc reports whether fun names the function name of the package at path.
func isFunc(pass *analysis.Pass, fun ast.Expr, path, name string) bool {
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
	return ok && obj.Pkg() != nil && obj.Pkg().Path() == path && obj.Name() == name
}
