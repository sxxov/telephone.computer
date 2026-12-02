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
// the names a protocol gives are exempt by name, below, each with its reason.

// protocolMethods are names that a protocol the app does not declare gives its conformances, each with as much of its
// parameters as pins it to that protocol: the Go analyzer's exemption of a method an interface declares.
var protocolMethods = []string{
	// SwiftUI's Layout and Shape.
	`sizeThatFits\(`, `path\(in\s`,
	// The core's gomobile Sink: RFC 5.6 names its methods Next and Done, and the Go rule judges them in core/api.
	`next\(_\s+answer:`, `done\(_\s+err:`,
	// XCTest runs an instance method whose name begins with test and that takes nothing.
	`test[A-Z]\w*\(\)`,
}

// buildNameRules refuses a kept name in a Swift file: lint.yml's keep pins a name to its file, which a regex cannot,
// so a Swift exception goes in protocolMethods with its reason (owner, 2026-11-23).
func buildNameRules(lexicon lint.Lexicon, kept []scope.Kept) ([]Rule, error) {
	for _, k := range kept {
		if strings.HasSuffix(k.Path, ".swift") {
			return nil, fmt.Errorf("lint.yml keeps %s in %s, but a SwiftLint rule cannot pin a name to its file: "+
				"exempt it in tools/codegen/swiftlint/names.go, with its reason", k.Name, k.Path)
		}
	}
	acting := strings.Join(lexicon.ListWords(lint.Acting), "|")
	asking := strings.Join(lexicon.ListWords(lint.Asking), "|")
	vague := lexicon.ListWords(lint.Vague)
	exempt := `(?!` + strings.Join(protocolMethods, "|") + `)`
	return []Rule{
		{
			ID:   "verb_name",
			Name: "Verb name",
			Regex: declaredFragment + `(?!(?:` + acting + `|` + asking + `)` + firstWordEndFragment + `)` + exempt + `[a-z]\w*+` +
				`(?!` + matchReturningFragment(`some\s+View\b`) + `)`,
			ExcludedMatchKinds: ruleProse,
			Message: "A function's name begins with a verb from tools/lint/verbs.txt that says what it does, never " +
				strings.Join(vague[:len(vague)-1], ", ") + " or " + vague[len(vague)-1] + " (proposal 0029)",
		},
		{
			ID:   "question_name",
			Name: "Question name",
			Regex: declaredFragment + `(?=(?:` + asking + `)` + firstWordEndFragment + `)` + exempt + `[a-z]\w*+` +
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
