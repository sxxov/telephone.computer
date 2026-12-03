// Package swiftlint holds the iOS app's SwiftLint custom rules (RFC 10.3), each a regex built from the named fragments
// in fragments.go, so a pattern two rules share is written once. tools/cmd/generate writes them to ConfigPath, the
// configuration ios/.swiftlint.yml reads as its child; `mise run gen --check` fails when that file has drifted from
// these rules. tools/lint/swiftlint/swiftlint_test.go holds every rule to its marked fixture.
//
// The rules are lint configuration: they change only through a proposal, never to get past a finding, and no baseline
// holds a finding back: an exception goes in its rule, with its reason (owner, 2026-11-23). These regexes read
// brackets three deep; a rule that needs more parsing comes as a SwiftSyntax proposal, not a longer regex.
package swiftlint
