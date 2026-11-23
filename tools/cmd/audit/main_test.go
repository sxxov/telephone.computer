package main

import (
	"path/filepath"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/workspace"
)

// The audit counts in every build check:analyzers loads: catchall's recover() in a file only the server's Linux build
// compiles, and once in a file both builds compile.
func TestBuilds(t *testing.T) {
	t.Parallel()
	patterns := workspace.Patterns([]string{"server"}) // the fixture's go.work
	fixture.Lint(t, filepath.Join("testdata", "builds"), driver.SlashMark, nil,
		func(dir string) ([]baselines.Finding, error) {
			_, found, err := check.Findings(dir, patterns)
			return found, err
		})
}
