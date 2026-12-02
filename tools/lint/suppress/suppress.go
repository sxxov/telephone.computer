// Package suppress reports lint suppression directives. A rule that is wrong for a case changes through a proposal, for
// every case at once; a directive would turn it off silently in one place, and nothing would count it.
//
// A line directive (//line or /*line) is one too: it moves the positions after it to another file, gen/ say, which the
// lint skips, so every rule there goes quiet. cgo's copy of a file that imports C (scope.IsCgoCopy) is full of cgo's
// own, which map it back to the file it stands for; only one that maps elsewhere is reported there.
package suppress

import (
	"go/ast"
	"go/token"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports golangci-lint's and staticcheck's suppression comments, and line directives, in hand-written files.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "suppress",
	Doc:  "reports lint suppression directives and line directives: fix the code, or propose a change to the rule",
	Run:  run,
})

// directives are the comment prefixes that switch a linter off; a space after the slashes still counts.
var directives = []string{"nolint", "lint:ignore", "lint:file-ignore"}

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) {
			continue
		}
		cgo := scope.IsCgoCopy(pass, file)
		for _, group := range file.Comments {
			for _, comment := range group.List {
				if strings.HasPrefix(comment.Text, "//line ") || strings.HasPrefix(comment.Text, "/*line ") {
					if !cgo || movesAway(pass, file, comment) {
						pass.Reportf(comment.Pos(), "no line directives: one moves the positions after it to "+
							"another file, gen/ say, where the rules go quiet")
					}
					continue
				}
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

// movesAway reports whether the line directive comment, in cgo's copy file, maps what follows it to a file other than
// the one the copy stands for. A //line directive takes effect at the next line, a /*line*/ one right after it; read
// through the file set, the effect is the scanner's own, an empty or relative file name included.
func movesAway(pass *analysis.Pass, file *ast.File, comment *ast.Comment) bool {
	after := comment.End()
	if strings.HasPrefix(comment.Text, "//") {
		lines := pass.Fset.File(comment.Pos())
		next := lines.PositionFor(comment.End(), false).Line + 1
		if next > lines.LineCount() {
			return false // nothing follows it
		}
		after = lines.LineStart(next)
	}
	return readFilename(pass, after) != readFilename(pass, file.Package)
}

// readFilename returns the file pos stands for, line directives applied.
func readFilename(pass *analysis.Pass, pos token.Pos) string {
	return pass.Fset.PositionFor(pos, true).Filename
}
