package main

import (
	"path/filepath"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/workspace"
)

// The audit counts in every build check:analyzers loads: catchall's recover() in a file only the server's Linux build
// compiles, and once in a file both builds compile.
func TestBuilds(t *testing.T) {
	t.Parallel()
	patterns := workspace.ListPatterns([]string{"server"}) // the fixture's go.work
	fixture.Lint(t, filepath.Join("testdata", "builds"), driver.SlashMark, nil,
		func(dir string) ([]baselines.Finding, error) {
			_, found, err := check.Collect(dir, patterns)
			return found, err
		})
}
