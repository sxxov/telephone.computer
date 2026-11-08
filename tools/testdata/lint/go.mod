// The lint fixture: a module laid out like the repository, core/, server/ and shared/ beside tools/, that
// TestLintRulesOnTheFixture lints in a copy with .golangci.yml at its root. sys/ stands in for golang.org/x/sys, and
// standin/ for telephone.computer/shared, so the lint needs no module cache; shared/ holds code as the repository's
// shared/ is laid out, linted by its path.
module probe

go 1.27.0

require (
	golang.org/x/sys v0.0.0
	telephone.computer/shared v0.0.0
)

replace (
	golang.org/x/sys => ./sys
	telephone.computer/shared => ./standin
)
