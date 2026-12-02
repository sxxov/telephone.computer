// Package prose reports tests that read docs/. A test that checks a doc pins prose, so the doc can no longer change
// freely, and a list kept in a doc has two owners. The code holds the list; the doc points to the file.
package prose

import (
	"go/ast"
	"go/token"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports any string constant in a _test.go file with a docs path segment, such as "docs/plan.md",
// "../docs" or the "docs" element of filepath.Join.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "prose",
	Doc:  "reports tests that read docs/: the code holds the list, and the doc points to the file",
	Run:  run,
})

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		if !scope.IsTestFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			lit, ok := node.(*ast.BasicLit)
			if !ok || lit.Kind != token.STRING {
				return true
			}
			if value, err := strconv.Unquote(lit.Value); err == nil && hasDocsSegment(value) {
				pass.Reportf(lit.Pos(), "tests never read docs/: the code holds the list, and the doc points to the file")
			}
			return true
		})
	}
	return nil, nil
}

// hasDocsSegment reports whether path has a segment "docs". A URL is not a file the test reads.
func hasDocsSegment(path string) bool {
	if strings.Contains(path, "://") {
		return false
	}
	for segment := range strings.SplitSeq(strings.ReplaceAll(path, `\`, "/"), "/") {
		if segment == "docs" {
			return true
		}
	}
	return false
}
