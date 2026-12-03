// Package lang holds what tools/cmd/codegen's generators write alike: a doc comment, a name split into snake case, the
// keywords a name may not be and a set of such words, and the folder a Kotlin file goes in. The core's plugin
// (tools/cmd/codegen) and the design tokens' generator (tools/internal/tokens) both use it.
package lang

import "strings"

// FormatDoc writes text as comment lines, each at indent behind prefix (// or ///), or nothing when text holds no
// words. A line of text is as a comment holds it: the one space after the marker is dropped, any further indent is
// kept, and no line ends in a space.
func FormatDoc(text, indent, prefix string) string {
	if strings.TrimSpace(text) == "" {
		return ""
	}
	var b strings.Builder
	for line := range strings.SplitSeq(strings.Trim(text, "\n"), "\n") {
		b.WriteString(strings.TrimRight(indent+prefix+" "+strings.TrimPrefix(line, " "), " \t") + "\n")
	}
	return b.String()
}

// FormatSnake splits a camel-case name into lower-case words joined by underscores, a word starting at each capital
// after the first letter: surfaceScreenBase is surface_screen_base, and ChatKind chat_kind, which a caller may
// upper-case.
func FormatSnake(name string) string {
	var b strings.Builder
	for i, r := range name {
		if i > 0 && r >= 'A' && r <= 'Z' {
			b.WriteByte('_')
		}
		b.WriteRune(r)
	}
	return strings.ToLower(b.String())
}

// FormatKotlinPath returns where a Kotlin file of package pkg goes, below a generated source root: kotlin/, then a
// folder per part of the package.
func FormatKotlinPath(pkg, name string) string {
	return "kotlin/" + strings.ReplaceAll(pkg, ".", "/") + "/" + name
}

// IsSwiftKeyword reports whether a name is a Swift keyword, which a declaration may only take in backticks.
func IsSwiftKeyword(name string) bool { return swiftKeywords[name] }

// IsKotlinKeyword reports whether a name is one of Kotlin's hard keywords, which a declaration may only take in
// backticks.
func IsKotlinKeyword(name string) bool { return kotlinKeywords[name] }

var (
	swiftKeywords = SplitWordSet("associatedtype class deinit enum extension func import init inout internal let operator " +
		"private protocol public rethrows static struct subscript typealias var break case continue default defer do " +
		"else fallthrough for guard if in repeat return switch where while as catch false is nil self Self super throw " +
		"throws true try Any")
	kotlinKeywords = SplitWordSet("as break class continue do else false for fun if in interface is null object package " +
		"return super this throw true try typealias typeof val var when while")
)

// SplitWordSet returns the set of the words in a list split at white space, as a generator writes a list of names it
// must avoid.
func SplitWordSet(words string) map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(words) {
		m[w] = true
	}
	return m
}
