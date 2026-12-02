package comments

import (
	"regexp"
	"slices"
	"strings"

	"telephone.computer/tools/lint"
)

var (
	signatureWordPattern = regexp.MustCompile(`[A-Za-z][A-Za-z0-9]*`)
	// The endings a word's shorter form may have past the letters it shares with the longer.
	signatureEndings = []string{"", "s", "es", "e", "ed", "d"}
	// The words a doc comment may add to its declaration's name and the words of its signature and still say nothing
	// more: articles, the verbs Go's docs open a function's doc with, and the little words that join the rest. A
	// method's doc may also say, straight after its name, that it implements an interface.
	signatureFiller = map[string]bool{
		"a": true, "an": true, "the": true, "of": true, "to": true, "for": true, "and": true, "or": true, "with": true,
		"is": true, "it": true, "its": true, "this": true, "that": true, "by": true, "in": true, "on": true,
		"from": true, "as": true, "be": true, "are": true, "s": true, "returns": true, "return": true, "given": true,
		"gets": true, "sets": true, "reports": true, "whether": true, "at": true, "into": true,
		"each": true, "every": true, "one": true, "own": true, "their": true, "which": true, "if": true,
	}
)

// describeRestatedSignature says that decl's doc comment only restates it: the doc opens with one of its names, after
// an article or none, and every other word is filler or a word of its code.
func describeRestatedSignature(decl declaration) string {
	words := signatureWordPattern.FindAllString(decl.doc, -1)
	if len(words) > 0 && signatureFiller[strings.ToLower(words[0])] {
		words = words[1:]
	}
	if len(words) == 0 || !slices.Contains(decl.names, words[0]) {
		return ""
	}
	rest := words[1:]
	if len(rest) > 0 && rest[0] == "implements" {
		rest = rest[1:]
	}
	for _, word := range rest {
		for _, part := range lint.SplitWords(word) {
			if !signatureFiller[part] && !slices.ContainsFunc(decl.words, func(w string) bool {
				return matchesSignatureStem(part, w)
			}) {
				return ""
			}
		}
	}
	return "the comment only restates " + words[0] + " and its signature: say why, or delete it"
}

// matchesSignatureStem reports whether a and b are one word in two forms: equal but for a plural's s, or sharing four
// letters or more, after which the shorter has at most an inflection's ending left (signatureEndings), as serves and
// Service, or Config and configuration, do; content and context do not.
func matchesSignatureStem(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	if strings.TrimSuffix(a, "s") == strings.TrimSuffix(b, "s") {
		return true
	}
	if len(a) > len(b) {
		a, b = b, a
	}
	common := 0
	for common < len(a) && a[common] == b[common] {
		common++
	}
	return common >= 4 && slices.Contains(signatureEndings, a[common:])
}
