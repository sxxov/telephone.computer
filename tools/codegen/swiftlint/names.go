package swiftlint

import (
	"fmt"
	"strings"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// The name rules hold proposal 0029's rule 1 in Swift, from the lexicon in tools/lint/verbs.txt, which the Go analyzer
// reads too, so a word means one thing in both trees: a function's name begins with a verb, a name that asks a yes/no
// question returns a Bool, and no free function is a bare xOf. A function that returns a view is named for the view
// it gives, as SwiftUI's body and modifiers are, so it is exempt. A regex cannot see what a function conforms to, so
// the names a protocol gives are exempt by name: lint.yml's source entries for the rule, each with its reason, which
// the regex refuses to match at the name.

// buildNameRules refuses a kept name in a Swift file: lint.yml's keep pins a name to its file, which a regex cannot,
// so a Swift exception is a source entry of the rule's in lint.yml, with its reason (owner, 2026-11-23).
func buildNameRules(lexicon lint.Lexicon, kept []scope.Kept) ([]Rule, error) {
	for _, k := range kept {
		if strings.HasSuffix(k.Path, ".swift") {
			return nil, fmt.Errorf("lint.yml keeps %s in %s, but a SwiftLint rule cannot pin a name to its file: "+
				"exempt it by a source entry of swiftlint.verb_name, with its reason", k.Name, k.Path)
		}
	}
	acting := strings.Join(lexicon.ListWords(lint.Acting), "|")
	asking := strings.Join(lexicon.ListWords(lint.Asking), "|")
	vague := lexicon.ListWords(lint.Vague)
	return []Rule{
		{
			ID:   "verb_name",
			Name: "Verb name",
			Regex: declaredFragment + `(?!(?:` + acting + `|` + asking + `)` + firstWordEndFragment + `)` + buildExemptFragment("verb_name") + `[a-z]\w*+` +
				`(?!` + matchReturningFragment(`some\s+View\b`) + `)`,
			ExcludedMatchKinds: ruleProse,
			Message: "A function's name begins with a verb from tools/lint/verbs.txt that says what it does, never " +
				strings.Join(vague[:len(vague)-1], ", ") + " or " + vague[len(vague)-1] + " (proposal 0029)",
		},
		{
			ID:   "question_name",
			Name: "Question name",
			Regex: declaredFragment + `(?=(?:` + asking + `)` + firstWordEndFragment + `)` + buildExemptFragment("question_name") + `[a-z]\w*+` +
				`(?!` + matchReturningFragment(`Bool\b(?![?!])`) + `)`,
			ExcludedMatchKinds: ruleProse,
			Message: "A function whose name asks a yes/no question, as is, has, can or a verb's -s form (matches) " +
				"does, returns a Bool (proposal 0029)",
		},
		// A free function is one declared at the start of a line, after any attributes and modifiers on that line:
		// a member is indented.
		{
			ID:   "bare_of",
			Name: "Bare of",
			Regex: `(?m)(?<=^|^(?:@\w{1,30}(?:\([^()\n]{0,100}\))?[ \t]{1,10}` +
				`|(?:public|package|internal|fileprivate|private|nonisolated)[ \t]{1,10}){1,4})func\s+[a-z]\w*Of(?!\w)`,
			ExcludedMatchKinds: ruleProse,
			Message: "A free function named xOf is a bare xOf: make it a method of what it reads, or begin it with " +
				"the verb that says what it does (proposal 0029)",
		},
	}, nil
}

// buildExemptFragment refuses a match at a name that a source entry of lint.yml's rule id matches: the names a
// protocol the app does not declare gives its conformances, each with as much of its parameters as pins it to that
// protocol, as the Go analyzer exempts a method an interface declares. With none, it refuses nothing.
func buildExemptFragment(id string) string {
	var sources []string
	for _, x := range scope.Lint.Swiftlint[id].Exclude {
		if x.Source != "" {
			sources = append(sources, x.Source)
		}
	}
	if len(sources) == 0 {
		return ""
	}
	return `(?!` + strings.Join(sources, "|") + `)`
}
