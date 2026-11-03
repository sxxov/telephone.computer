// Package sensitive keeps raw content in shared/sensitive values. Raw content lives in them, and they print as
// [redacted]; only server/ingest and server/llm may reveal what they hold, through sensitive.RevealText and
// sensitive.RevealMedia, so a reveal anywhere else is reported. In those two packages, a revealed value may only be
// wrapped again, given to the request encoder or reduced to a fact (flow.go); and an error made outside them may print
// what it was given, so each must leave them wrapped in sensitive.NewErr (errs.go). Reflection's way around the values
// is nounsafe's to report.
package sensitive

import (
	"go/ast"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Reveal is the name prefix of every function or method of shared/sensitive that hands out the raw value.
const Reveal = "Reveal"

// Analyzer reports any use of a Reveal function or method of shared/sensitive outside server/ingest and server/llm;
// and in them, each use of a revealed value that may let it out, and each return of an error that may have been made
// outside them, unwrapped.
var Analyzer = &analysis.Analyzer{
	Name: "sensitive",
	Doc: "reports revealing a shared/sensitive value outside server/ingest and server/llm, a revealed value going " +
		"elsewhere than a new sensitive value, the request encoder or a fact in them, and an error made outside them " +
		"leaving them without sensitive.NewErr",
	Run: run,
}

func run(pass *analysis.Pass) (any, error) {
	switch {
	case scope.Under(pass.Pkg.Path(), scope.ContentPath...):
		checkErrors(pass)
		checkFlow(pass)
		return nil, nil
	case scope.Under(pass.Pkg.Path(), scope.Sensitive): // it defines how a value is revealed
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
