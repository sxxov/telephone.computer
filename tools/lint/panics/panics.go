// Package panics reports a panic in the recorder or the player whose value is not a constant of a basic type. The
// recorder handles recorded values before they are scrubbed, and the player, in a replay build, what a person types; a
// panic prints its value to the crash output, and on into whatever keeps that, so a value made at run time could carry
// a recorded or typed one out, as a security review found. A constant is written in the code, so it can hold nothing
// recorded. Its type must be a basic one as well: the crash output prints a value of a named type through its Error or
// String method, which can read run-time state. The rule holds every file of core/replay and the packages below it,
// and every file that only the recorder or the replay build compiles, such as a network's tap (scope.HasBuildTag);
// tests are not.
//
// Each file is type-checked in the build that compiles it: the checks load the recorder and the replay builds too
// (workspace.Configurations).
package panics

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports a call to panic, in the recorder, whose argument is not a constant of a basic type.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "panics",
	Doc: "reports a panic in the recorder and the player (core/replay, and files only the recorder or replay build " +
		"compiles) whose value is not a constant of a basic type",
	Run: run,
})

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		if !scope.IsCodeFile(pass, file) || !scope.HasBuildTag(pass, file, scope.RecorderTag, scope.ReplayTag) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok || len(call.Args) != 1 {
				return true
			}
			if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Builtin); !ok || fn.Name() != "panic" {
				return true
			}
			checkPanicValue(pass, call.Args[0])
			return true
		})
	}
	return nil, nil
}

// checkPanicValue reports a panic's argument that is not a constant of a basic type.
func checkPanicValue(pass *analysis.Pass, arg ast.Expr) {
	value := pass.TypesInfo.Types[arg]
	switch _, basic := types.Unalias(value.Type).(*types.Basic); {
	case value.Value == nil:
		pass.Reportf(arg.Pos(), "panics in the recorder with a value made at run time, which could carry a recorded "+
			"value into the crash output: panic with a constant")
	case !basic:
		pass.Reportf(arg.Pos(), "panics in the recorder with a constant of type %s, which the crash output prints "+
			"through its methods, and they can read run-time state: panic with a constant of a basic type",
			types.TypeString(value.Type, types.RelativeTo(pass.Pkg)))
	}
}
