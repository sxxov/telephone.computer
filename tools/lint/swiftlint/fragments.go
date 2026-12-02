package swiftlint

import "strings"

// The fragments the rules share, each written once. A fragment changes every rule that uses it, so a change to one is
// a change to each of those rules (RFC 10.3), held to its marks in tools/lint/swiftlint/testdata.

// tickFragment is a backtick, which Swift writes around a name to use it as an identifier, and which a Go raw string
// cannot hold.
const tickFragment = "`"

// modulePrefix is where a free function's name may stand: alone, with no word, dot or backtick before it and not
// declared (after func), or through the module that declares it, Swift, Foundation or Darwin, its name spaced from its
// dot, on the line before, or with a comment between. So a method of that name on a value is not the free function.
const modulePrefix = `(?:(?<![\w.` + tickFragment + `]|func\s)|(?<=\b(?:Swift|Foundation|Darwin)(?:\s{1,100}|//[^\n]{0,150}|/\*[^*]{0,150}\*/){0,8}\.\s{0,100}))`

// notLabelFragment holds a name to the whole name, not the start of a longer one, and not an argument label.
const notLabelFragment = `(?![\w` + tickFragment + `]|\s*:)`

// buildFreeFunctionFragment matches the name of a free function, one of names, called or passed as a value: where
// modulePrefix allows it, in backticks or not. The lookahead first is for speed: the lookbehinds run only where a name
// starts.
func buildFreeFunctionFragment(names ...string) string {
	name := "(?:" + strings.Join(names, "|") + ")"
	return "(?=" + tickFragment + "?" + name + ")" + modulePrefix + tickFragment + "?" + name + tickFragment + "?"
}

// literal is a one-line string literal with no interpolation: fixed text.
const literal = `"(?:[^"\\\n]|\\[^(\n])*+"`

// interpolated is a one-line string literal whose interpolations hold no string and nest brackets one deep.
const interpolated = `"(?:[^"\\\n]|\\[^(\n]|\\\((?:[^()"\n]|\([^()"\n]*\))*+\))*+"`

// depth is how deep argument reads brackets. A rule that needs more parsing than this comes as a SwiftSyntax proposal,
// not a deeper regex.
const depth = 3

// argumentFragment matches one argument of a call, up to the comma or bracket that ends it: text, interpolated
// strings and brackets nested depth deep, but no raw string (#) and no string inside an interpolation, which it cannot
// read.
var argumentFragment = func() string {
	inner := `(?:[^()\[\]{}"#]|` + interpolated + `)*+`
	for range depth - 1 {
		inner = `(?:[^()\[\]{}"#]|` + interpolated + `|[(\[{]` + inner + `[)\]}])*+`
	}
	return `(?:[^()\[\]{}",#]|` + interpolated + `|[(\[{]` + inner + `[)\]}])++`
}()

// fixedMessageFragment is what may follow a crash's message parenthesis, or its condition's comma: a literal, or no
// message and the file: or line: argument.
const fixedMessageFragment = `(?:` + literal + `\s*[,)]|(?:file|line)\s*:)`

// buildImportFragment matches an import of one of modules, whole or one symbol of it.
func buildImportFragment(modules ...string) string {
	return `\bimport\s+(?:(?:typealias|struct|class|enum|protocol|let|var|func)\s+)?(?:` + strings.Join(modules, "|") +
		`)\b`
}

// implicitMemberFragment is the dot of an implicit member: no word, closing bracket or key path's backslash before it,
// so ScenePhase.background, value.primary and \.primary name no style.
const implicitMemberFragment = `(?<![\w\])}\\])\.`

// declaredFragment is where a declared function's name begins: after func, but not in an override, whose name
// its superclass gives, nor in a Swift Testing test, named for the behaviour it holds as a Go TestXxx is, nor in an
// import of one function, which another module names. The lookahead first is for speed: the lookbehinds run only at a
// func.
const declaredFragment = `(?=func\s)` +
	`(?<!\bimport\s{1,20})` +
	`(?<!\boverride(?:\s{1,20}\w{1,20}){0,4}\s{1,20})` +
	`(?<!@Test(?:\([^()]{0,300}\))?(?:\s{1,20}@?\w{1,30}){0,4}\s{1,20})` +
	`func\s+`

// firstWordEndFragment is where a name's first word ends: at a capital, a digit, an underscore, a bracket or a space.
const firstWordEndFragment = `(?![a-z])`

// generics is a generic parameter clause, its angle brackets nested once.
const generics = `<(?:[^<>]|<[^<>]*+>)*+>`

// parameters is a parameter list, its brackets nested depth deep.
var parameters = func() string {
	inner := `[^()]*+`
	for range depth - 1 {
		inner = `(?:[^()]|\(` + inner + `\))*+`
	}
	return `\(` + inner + `\)`
}()

// matchReturningFragment matches what follows a function's name up to its result, which result matches: its generic
// clause, parameters and effects.
func matchReturningFragment(result string) string {
	return `\s*+(?:` + generics + `\s*+)?` + parameters +
		`(?:\s*+(?:async|throws(?:\s*+\([^()]*+\))?|rethrows))*+\s*+->\s*+` + result
}

// matchUnderFragment looks past the rest of a comment's lines to the two lines of code under them, for what follows on
// either, up to any comment of its own: a declaration's value often stands on the line after it, as a computed
// property's or a one-line body's does.
func matchUnderFragment(follows string) string {
	code := `(?:[^\n/]|/(?!/))*?`
	return `(?=[^\n]*+\n(?:[ \t]*+//[^\n]*+\n){0,20}+(?![ \t]*+//)(?:` + code + follows + `|[^\n]*+\n` + code + follows +
		`))`
}
