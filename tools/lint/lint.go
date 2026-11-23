// Package lint holds the rules of proposal 0029 that hold names and layout, what they share: how a name splits into
// words and which names an interface chose, and the word lists they share with the Swift and Kotlin rules, which read
// the same files from the repository.
package lint

import _ "embed"

// The lists are embedded here, beside them, as go:embed cannot reach a parent folder from a rule's package.
var (
	//go:embed verbs.txt
	LexiconText string
	//go:embed kept.txt
	KeptText string
	//go:embed packages.txt
	PackagesText string
)
