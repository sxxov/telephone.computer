// Package sensitive reports unwrapping raw content outside the two packages allowed to read it. Raw content lives in
// shared/sensitive values, which print as [redacted]; only server/ingest and server/llm may reveal what they hold,
// through sensitive.RevealText and sensitive.RevealMedia. Reflection's way around them is nounsafe's to report.
package sensitive

import (
	"go/ast"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Reveal is the name prefix of every function or method of shared/sensitive that hands out the raw value.
const Reveal = "Reveal"

// readers may reveal a sensitive value: the content path, and the sensitive package itself, which defines how.
var readers = append([]string{scope.Sensitive}, scope.ContentPath...)

// Analyzer reports any use of a Reveal function or method of shared/sensitive outside server/ingest and server/llm.
var Analyzer = &analysis.Analyzer{
	Name: "sensitive",
	Doc:  "reports revealing a shared/sensitive value outside server/ingest and server/llm",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	if scope.Under(pass.Pkg.Path(), readers...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			ident, ok := node.(*ast.Ident)
			if !ok {
				return true
			}
			obj := pass.TypesInfo.Uses[ident]
			if obj != nil && obj.Pkg() != nil && obj.Pkg().Path() == scope.Sensitive && strings.HasPrefix(obj.Name(), Reveal) {
				pass.Reportf(ident.Pos(), "%s reveals raw content: only server/ingest and server/llm may", obj.Name())
			}
			return true
		})
	}
	return nil, nil
}
