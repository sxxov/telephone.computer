package scope

import (
	"go/ast"
	"go/build/constraint"
	"go/parser"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
)

// RecorderTag is the build tag of the recorder build: the only build that may hold a recorder's tap, and with the
// replay build the only ones that may import core/replay outside it, so no release build records.
const RecorderTag = "recorder"

// ReplayTag is the build tag of the replay build: the apps' journey builds, whose core links a replay account to the
// player of core/replay (RFC 9.2, step 6). With the recorder build it is the only one that may import core/replay
// outside it, so no release build holds the player, its test root or a recording.
const ReplayTag = "replay"

// maxOtherTags bounds the other tags RequiresTag tries every combination of; a line with more is not provably tagged.
const maxOtherTags = 16

// RequiresTag reports whether file's //go:build line is false whenever every one of tags is unset, whatever the other
// tags are: a file that only a build with at least one of tags compiles. The line is evaluated once over the set, so
// "recorder || replay" requires {recorder, replay}, and "replay || ios" does not, since a build with neither but ios
// compiles it. A file with no //go:build line requires no tag.
func RequiresTag(file *ast.File, tags ...string) bool {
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
	others := listOtherTags(expr, tags, nil)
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

// HasBuildTag reports whether file, of the pass's package, belongs to core/replay or to a build with one of tags: a
// file of core/replay or a package below it, or a file that only a build with at least one of tags compiles
// (RequiresTag), such as a network's tap under the recorder tag. Outside tests, only such files may import core/replay.
func HasBuildTag(pass *analysis.Pass, file *ast.File, tags ...string) bool {
	return IsUnder(pass.Pkg.Path(), Replay) || RequiresTag(file, tags...)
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

// listOtherTags appends expr's tags other than tags to seen, once each.
func listOtherTags(expr constraint.Expr, tags []string, seen []string) []string {
	switch expr := expr.(type) {
	case *constraint.TagExpr:
		if !slices.Contains(tags, expr.Tag) && !slices.Contains(seen, expr.Tag) {
			seen = append(seen, expr.Tag)
		}
	case *constraint.NotExpr:
		seen = listOtherTags(expr.X, tags, seen)
	case *constraint.AndExpr:
		seen = listOtherTags(expr.Y, tags, listOtherTags(expr.X, tags, seen))
	case *constraint.OrExpr:
		seen = listOtherTags(expr.Y, tags, listOtherTags(expr.X, tags, seen))
	}
	return seen
}
