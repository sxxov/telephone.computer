package analyzers_test

import (
	"os"
	"slices"
	"testing"

	"telephone.computer/tools/analyzers"
)

// TestEveryAnalyzerIsOn is the meta-test: each analyzer package beside this one is switched on, under its own name.
func TestEveryAnalyzerIsOn(t *testing.T) {
	t.Parallel()
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	var packages []string
	for _, entry := range entries {
		if entry.IsDir() && entry.Name() != "internal" {
			packages = append(packages, entry.Name())
		}
	}
	var on []string
	for _, analyzer := range analyzers.All {
		on = append(on, analyzer.Name)
	}
	slices.Sort(on)
	if !slices.Equal(packages, on) {
		t.Fatalf("analyzer packages %v, but All switches on %v: add each to analyzers.All under its package's name",
			packages, on)
	}
}
