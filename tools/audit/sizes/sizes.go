// Package sizes counts files and functions over the size caps, in every module go.work uses. Generated files are
// exempt.
package sizes

import (
	"go/ast"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// The caps are v1's (AP-07), kept for v3 until a proposal changes them: a file or function past them holds more than
// one idea.
const (
	FileLines     = 400
	TestFileLines = 800
	FuncLines     = 80
)

// Analyzer reports each file over its cap at its package clause, and each function over the cap at its name.
var Analyzer = &analysis.Analyzer{
	Name: "sizes",
	Doc:  "counts files over 400 lines (tests 800) and functions over 80 lines",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Under(pass.Pkg.Path(), scope.Root) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		limit := FileLines
		if scope.TestFile(pass, file) {
			limit = TestFileLines
		}
		if lines := pass.Fset.File(file.Pos()).LineCount(); lines > limit {
			pass.Reportf(file.Package, "file has %d lines, over the cap of %d", lines, limit)
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			lines := pass.Fset.Position(fn.End()).Line - pass.Fset.Position(fn.Pos()).Line + 1
			if lines > FuncLines {
				pass.Reportf(fn.Name.Pos(), "%s has %d lines, over the cap of %d", fn.Name.Name, lines, FuncLines)
			}
		}
	}
	return nil, nil
}
