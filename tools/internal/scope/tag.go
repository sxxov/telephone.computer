package scope

import (
	"go/ast"
	"go/build/constraint"
	"go/parser"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
)

// RecorderTag is the build tag of the recorder build: the only build that may hold a recorder's tap, or anything that
// imports core/replay outside it, so no release build records.
const RecorderTag = "recorder"

// maxOtherTags bounds the other tags RequiresTag tries every combination of; a line with more is not provably tagged.
const maxOtherTags = 16

// RequiresTag reports whether file's //go:build line is false whenever tag is unset, whatever the other tags are: a
// file that only a build with tag compiles. A file with no //go:build line requires no tag.
func RequiresTag(file *ast.File, tag string) bool {
	var expr constraint.Expr
	for _, group := range file.Comments {
		if group.Pos() >= file.Package {
			break
		}
		for _, comment := range group.List {
			if constraint.IsGoBuild(comment.Text) {
				if parsed, err := constraint.Parse(comment.Text); err == nil {
					expr = parsed
				}
			}
		}
	}
	if expr == nil {
		return false
	}
	others := listOtherTags(expr, tag, nil)
	if len(others) > maxOtherTags {
		return false
	}
	for set := range 1 << len(others) {
		on := map[string]bool{}
		for i, other := range others {
			on[other] = set&(1<<i) != 0
		}
		if expr.Eval(func(name string) bool { return on[name] }) {
			return false
		}
	}
	return true
}

// HasRecorderTag reports whether file, of the pass's package, is the recorder's: a file of core/replay or a package
// below it, or a file that only the recorder build compiles (RequiresTag), such as a network's tap. Only the recorder
// may import core/replay outside tests, and it handles recorded values before they are scrubbed.
func HasRecorderTag(pass *analysis.Pass, file *ast.File) bool {
	return IsUnder(pass.Pkg.Path(), Replay) || RequiresTag(file, RecorderTag)
}

// ParseTagIgnored parses, with mode, each Go file of the pass's package that the build being checked leaves out
// (pass.IgnoredFiles: another tag, another GOOS), so one run of an analyzer reads every build's files, as syntax. Each
// joins pass.Fset, so IsTestFile and the file's name read as for a type-checked file.
func ParseTagIgnored(pass *analysis.Pass, mode parser.Mode) ([]*ast.File, error) {
	var files []*ast.File
	for _, name := range pass.IgnoredFiles {
		if !strings.HasSuffix(name, ".go") {
			continue
		}
		src, err := pass.ReadFile(name)
		if err != nil {
			return nil, err
		}
		file, err := parser.ParseFile(pass.Fset, name, src, mode)
		if err != nil {
			return nil, err
		}
		files = append(files, file)
	}
	return files, nil
}

// listOtherTags appends expr's tags other than tag to seen, once each.
func listOtherTags(expr constraint.Expr, tag string, seen []string) []string {
	switch expr := expr.(type) {
	case *constraint.TagExpr:
		if expr.Tag != tag && !slices.Contains(seen, expr.Tag) {
			seen = append(seen, expr.Tag)
		}
	case *constraint.NotExpr:
		seen = listOtherTags(expr.X, tag, seen)
	case *constraint.AndExpr:
		seen = listOtherTags(expr.Y, tag, listOtherTags(expr.X, tag, seen))
	case *constraint.OrExpr:
		seen = listOtherTags(expr.Y, tag, listOtherTags(expr.X, tag, seen))
	}
	return seen
}
