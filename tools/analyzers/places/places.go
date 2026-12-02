// Package places reports a path of ours written in a rule's code. Where a rule applies, what it spares and the packages
// it compares are lint.yml's to say (proposal 0032), where a review reads each with its why and the check proves it
// names something in the tree; a path written in Go is one neither sees.
package places

import (
	"go/ast"
	"go/constant"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports a constant string, where its value is written, that names a path of ours: one under the module
// path, or one whose first name is a folder at the repository's root.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "places",
	Doc:  "reports a path of ours written in a rule's code: name it in lint.yml, as a place or the rule's setting",
	Run:  run,
})

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		for _, decl := range file.Decls {
			if !isTestCase(pass, file, decl) {
				reportPaths(pass, decl)
			}
		}
	}
	return nil, nil
}

// isTestCase reports whether decl is a test, benchmark, fuzz test or example, whose paths are its cases' data: an arch
// test's rule is in its package's other declarations, which the analyzer holds, test files' included.
func isTestCase(pass *analysis.Pass, file *ast.File, decl ast.Decl) bool {
	fn, ok := decl.(*ast.FuncDecl)
	if !ok || fn.Recv != nil || !scope.IsTestFile(pass, file) {
		return false
	}
	return slices.ContainsFunc([]string{"Test", "Benchmark", "Fuzz", "Example"}, func(prefix string) bool {
		return strings.HasPrefix(fn.Name.Name, prefix)
	})
}

// reportPaths reports each path of ours that decl writes.
func reportPaths(pass *analysis.Pass, decl ast.Decl) {
	ast.Inspect(decl, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.ImportSpec:
			return false
		// A named constant is reported where its value is written, not at each use.
		case *ast.Ident, *ast.SelectorExpr:
			return !isConstant(pass, node.(ast.Expr))
		case ast.Expr:
			if !isConstant(pass, node) {
				return true
			}
			if value := constant.StringVal(pass.TypesInfo.Types[node].Value); isPathOfOurs(value) {
				pass.Reportf(node.Pos(), "%q names a path of ours: read it from lint.yml, as a place or the rule's setting",
					value)
			}
			return false
		}
		return true
	})
}

// isConstant reports whether expr is a constant string.
func isConstant(pass *analysis.Pass, expr ast.Expr) bool {
	value := pass.TypesInfo.Types[expr].Value
	return value != nil && value.Kind() == constant.String
}

// isPathOfOurs reports whether value names a path of ours: a package under the module path, or a path, a function
// entry's included, whose first name is a folder at the root. A bare word is no path, as a rule's own name may be a
// folder's.
func isPathOfOurs(value string) bool {
	if rest, ok := strings.CutPrefix(value, scope.Root+"/"); ok {
		return rest != ""
	}
	first, _, found := strings.Cut(strings.TrimLeft(value, "(*"), "/")
	return found && !strings.ContainsAny(value, " \t\n") && slices.Contains(scope.TreeFolders, first)
}
