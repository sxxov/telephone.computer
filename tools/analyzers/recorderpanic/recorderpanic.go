// Package recorderpanic reports a panic in the recorder whose value is not a constant of a basic type. The recorder
// handles recorded values before they are scrubbed, and a panic prints its value to the crash output, and on into
// whatever keeps that, so a value made at run time could carry a recorded one out (V1-14's security review). A constant
// is written in the code, so it can hold nothing recorded. Its type must be a basic one as well: the crash output prints
// a value of a named type through its Error or String method, which can read run-time state. The recorder is every
// file of core/replay and the packages below it, and every file that only the recorder build compiles, such as a
// network's tap (scope.Recorder); tests are not.
//
// Each file is type-checked in the build that compiles it: the checks load the recorder build too
// (workspace.Configurations).
package recorderpanic

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports a call to panic, in the recorder, whose argument is not a constant of a basic type.
var Analyzer = &analysis.Analyzer{
	Name: "recorderpanic",
	Doc: "reports a panic in the recorder (core/replay and recorder-only files) whose value is not a constant of a " +
		"basic type",
	Run: run,
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) || scope.GeneratedFile(pass, file) || !scope.Recorder(pass, file) {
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
			check(pass, call.Args[0])
			return true
		})
	}
	return nil, nil
}

// check reports a panic's argument that is not a constant of a basic type.
func check(pass *analysis.Pass, arg ast.Expr) {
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
