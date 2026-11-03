// Package nosuppress reports lint suppression directives. A rule that is wrong for a case changes through a proposal,
// for every case at once; a directive would turn it off silently in one place, and nothing would count it.
package nosuppress

import (
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports golangci-lint's and staticcheck's suppression comments in hand-written files.
var Analyzer = &analysis.Analyzer{
	Name: "nosuppress",
	Doc:  "reports lint suppression directives: fix the code, or propose a change to the rule",
	Run:  run,
}

// directives are the comment prefixes that switch a linter off; a space after the slashes still counts.
var directives = []string{"nolint", "lint:ignore", "lint:file-ignore"}

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		for _, group := range file.Comments {
			for _, comment := range group.List {
				text := strings.TrimSpace(strings.TrimPrefix(comment.Text, "//"))
				for _, directive := range directives {
					if strings.HasPrefix(text, directive) {
						pass.Reportf(comment.Pos(), "no lint suppressions: fix the code, or propose a change to the rule")
						break
					}
				}
			}
		}
	}
	return nil, nil
}
