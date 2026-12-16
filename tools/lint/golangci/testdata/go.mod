// The lint fixture: a module laid out like the repository, core/, server/ and shared/ beside tools/, that
// TestLintRulesOnTheFixture lints in a copy with .golangci.yml at its root. sys/, zerolog/ and zeroconfig/ stand in for
// golang.org/x/sys, github.com/rs/zerolog and go.mau.fi/zeroconfig, so the lint needs no module cache; telephone/ stands
// in for the repository's module, for the generated queries depguard fences by path; shared/ holds code as the
// repository's shared/ is laid out, linted by its path.
module probe

go 1.27.0

require (
	github.com/rs/zerolog v0.0.0
	go.mau.fi/zeroconfig v0.0.0
	golang.org/x/sys v0.0.0
	telephone.computer v0.0.0
)

replace (
	github.com/rs/zerolog => ./zerolog
	go.mau.fi/zeroconfig => ./zeroconfig
	golang.org/x/sys => ./sys
	telephone.computer => ./telephone
)
