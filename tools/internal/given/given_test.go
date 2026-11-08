package given_test

import (
	"go/ast"
	"go/types"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
)

// analyzer reports each of the package's functions taken as a value, and where what a call of check or lenient is
// given reaches a value the walk does not trust. Its leaves' trust test trusts a constant of a basic type and a call
// of trusted; check trusts no open variable, and lenient every one.
var analyzer = &analysis.Analyzer{
	Name: "giventest",
	Doc:  "reports where what check and lenient are given reaches an untrusted value",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	leaf := func(x ast.Expr) bool {
		if tv := pass.TypesInfo.Types[x]; tv.Value != nil {
			_, basic := types.Unalias(tv.Type).(*types.Basic)
			return basic
		}
		return callee(pass, x) == "trusted"
	}
	index := given.New(pass, pass.Files)
	walks := map[string]given.Walk{
		"check":   {Index: index, Leaf: leaf},
		"lenient": {Index: index, Leaf: leaf, Open: true},
	}
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			if id, ok := node.(*ast.Ident); ok {
				if fn, ok := pass.TypesInfo.Uses[id].(*types.Func); ok && fn.Pkg() == pass.Pkg && index.Valued(id) {
					pass.Reportf(id.Pos(), "%s is taken as a value", id.Name)
				}
			}
			call, ok := node.(*ast.CallExpr)
			if walk, judged := walks[callee(pass, node)]; ok && judged && len(call.Args) == 1 {
				if at := walk.Untrusted(call.Args[0]); at != nil {
					pass.Reportf(at.Pos(), "%s is given %s", callee(pass, call), types.ExprString(at))
				}
			}
			return true
		})
	}
	return nil, nil
}

// callee is the name of the function node calls, or "".
func callee(pass *analysis.Pass, node ast.Node) string {
	if call, ok := node.(*ast.CallExpr); ok {
		if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); ok {
			return fn.Name()
		}
	}
	return ""
}

func TestTheWalkReachesEveryLeafAValueIsGiven(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), analyzer, "flow")
}
