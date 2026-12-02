// Package comments holds rule 4 of proposal 0029: a comment says why, never what. It refuses the shapes a what-comment
// takes that a machine can tell apart: a ticket's id, a note of where work stands, a marker with no reason, a value
// the code a comment documents already states, and a doc comment that only says its declaration again. A bare citation
// of a locked decision or of the product's spec stays, and nothing requires a comment anywhere: the rule judges the
// comments there are.
package comments

import (
	"go/ast"
	"regexp"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/tickets/id"
	"telephone.computer/tools/lint"
)

// Analyzer reports a comment that names a ticket, notes a status, marks work with no reason, restates a value of the
// code it documents, or only restates its declaration.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "comments",
	Doc: "reports a comment that names a ticket, notes a status, marks work with no reason, restates a value the " +
		"code it documents states, or only restates its declaration's name and signature",
	Run: func(pass *analysis.Pass) (any, error) {
		for _, file := range pass.Files {
			if !scope.IsGeneratedFile(pass, file) {
				judgeFile(pass, file)
			}
		}
		return nil, nil
	},
})

var (
	ticketPattern    = regexp.MustCompile(id.Pattern)
	statusPattern    = regexp.MustCompile(lint.StatusPattern)
	directivePattern = regexp.MustCompile(`^//(?:line |extern |export |[a-z0-9]+:[a-z0-9])`)
	// A marker opens its line and gives a reason after it, or none: an owner in parentheses and a colon are no reason.
	markerPattern = regexp.MustCompile(`(?m)^[\s/*]*(?:TODO|FIXME)\b(?:\([^)]*\))?:?[\s/*]*$`)
)

func judgeFile(pass *analysis.Pass, file *ast.File) {
	for _, group := range file.Comments {
		for _, comment := range group.List {
			if fault := describeNote(comment.Text); fault != "" {
				pass.Reportf(comment.Pos(), "%s", fault)
			}
		}
	}
	for _, decl := range listDeclarations(file) {
		if fault := describeRestatedValue(pass, decl); fault != "" {
			pass.Reportf(decl.name.Pos(), "%s", fault)
		} else if fault := describeRestatedSignature(decl); fault != "" {
			pass.Reportf(decl.name.Pos(), "%s", fault)
		}
	}
}

// describeNote says what is wrong with a comment that names a ticket, notes a status or marks work with no reason.
// A directive (//go:build, //nolint) is no prose.
func describeNote(text string) string {
	if isDirective(text) {
		return ""
	}
	switch {
	case ticketPattern.MatchString(text):
		return ticketPattern.FindString(text) + " is a ticket id: say why in words, and keep the id in the ticket"
	case statusPattern.MatchString(text):
		return `"` + statusPattern.FindString(text) + `" notes a status: it goes stale here, so it belongs in the ticket`
	case markerPattern.MatchString(text):
		return "a TODO or FIXME without a reason: say what is wrong and why it waits"
	}
	return ""
}

// isDirective reports whether text is a comment the toolchain reads, in the shapes go/ast's CommentGroup.Text leaves
// out: //line, //extern and //export, and a lower-case word and a colon with no space after the slashes (//go:build,
// //nolint:errcheck). //TODO: is prose.
func isDirective(text string) bool { return directivePattern.MatchString(text) }
