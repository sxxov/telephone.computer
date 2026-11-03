// The lint fixture: a module laid out like the repository, core/ beside tools/, that TestLintRulesOnTheFixture lints
// in a copy with .golangci.yml at its root. sys/ stands in for golang.org/x/sys, so the lint needs no module cache.
module probe

go 1.27.0

require golang.org/x/sys v0.0.0

replace golang.org/x/sys => ./sys
