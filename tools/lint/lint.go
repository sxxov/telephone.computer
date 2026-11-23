// Package lint holds the rules of proposal 0029 that hold names and layout, and the word lists they share with the
// Swift and Kotlin rules, which read the same files from the repository.
package lint

import _ "embed"

// Lexicon is verbs.txt: the verbs a function's name may begin with, the vague ones it may not, and the words that
// ask a yes/no question.
//
//go:embed verbs.txt
var Lexicon string

// Kept is kept.txt: the names the owner keeps though they begin with no verb, each pinned to its file.
//
//go:embed kept.txt
var Kept string
