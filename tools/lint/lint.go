// Package lint holds every rule of ours, one package each: the analyzers and the audit's metrics, which
// tools/internal/rules lists, and the arch tests, which go test runs. This package holds what the rules of proposal
// 0029, which hold names and layout, share: how a name splits into words and which names an interface chose, and the
// word lists they share with the Swift and Kotlin rules, which read the same files from the repository.
package lint

import _ "embed"

// The lists are embedded here, beside them, as go:embed cannot reach a parent folder from a rule's package.
var (
	//go:embed verbs.txt
	LexiconText string
	//go:embed packages.txt
	PackagesText string
)
