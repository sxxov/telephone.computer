// Package nounsafe reports unsafe and reflection's ways past unexported fields in first-party code under server/ and
// shared/. With them, code reads a shared/sensitive value without RevealText or RevealMedia: reflect.NewAt over
// Value.UnsafePointer calls the hidden closure with no unsafe import at all. Generated files, recognised by their
// "Code generated ... DO NOT EDIT." header, are not first-party: protobuf's generated code imports unsafe.
package nounsafe

import (
	"go/ast"
	"go/types"
	"strconv"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/analyzers/internal/scope"
)

// Analyzer reports importing unsafe, and using reflect.NewAt, Value.UnsafePointer or Value.UnsafeAddr, in hand-written
// code under server/ and shared/, tests included.
var Analyzer = &analysis.Analyzer{
	Name: "nounsafe",
	Doc:  "reports unsafe and reflect's unsafe accessors under server/ and shared/: they read sensitive values",
	Run:  run,
}

// banned are reflect's functions and methods that hand out an address reflection may not otherwise use.
var banned = map[string]bool{
	"reflect.NewAt":                 true,
	"(reflect.Value).UnsafePointer": true,
	"(reflect.Value).UnsafeAddr":    true,
}

const why = "reaches past unexported fields, so it can read a shared/sensitive value"

func run(pass *analysis.Pass) (any, error) {
	if !scope.Under(pass.Pkg.Path(), scope.Root+"/server", scope.Root+"/shared") {
		return nil, nil
	}
	for _, file := range pass.Files {
		if ast.IsGenerated(file) {
			continue
		}
		for _, spec := range file.Imports {
			if path, err := strconv.Unquote(spec.Path.Value); err == nil && path == "unsafe" {
				pass.Reportf(spec.Pos(), "imports unsafe, which %s", why)
			}
		}
		ast.Inspect(file, func(node ast.Node) bool {
			if ident, ok := node.(*ast.Ident); ok {
				if fn, ok := pass.TypesInfo.Uses[ident].(*types.Func); ok && banned[fn.FullName()] {
					pass.Reportf(ident.Pos(), "%s %s", fn.FullName(), why)
				}
			}
			return true
		})
	}
	return nil, nil
}
