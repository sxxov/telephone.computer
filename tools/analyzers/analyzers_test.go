package analyzers_test

import (
	"os"
	"slices"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/analyzers"
)

// TestEveryAnalyzerIsOn is the meta-test: each analyzer package beside this one, and each rule's package in
// tools/lint, is switched on, in All or V1, under its own name.
func TestEveryAnalyzerIsOn(t *testing.T) {
	t.Parallel()
	var packages []string
	for _, dir := range []string{".", "../lint"} {
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		for _, entry := range entries {
			if entry.IsDir() && entry.Name() != "internal" {
				packages = append(packages, entry.Name())
			}
		}
	}
	slices.Sort(packages)
	var on []string
	for _, analyzer := range slices.Concat(analyzers.All, analyzers.V1) {
		if !slices.Contains(on, analyzer.Name) {
			on = append(on, analyzer.Name)
		}
	}
	slices.Sort(on)
	if !slices.Equal(packages, on) {
		t.Fatalf("analyzer packages %v, but All and V1 switch on %v: add each to analyzers.All under its package's name",
			packages, on)
	}
}

// The recorder's hook is guarded in both trees, each of which holds a tap until v1's cutover: v3's in the WhatsApp
// network package, v1's in its connector runtime.
func TestTheRecordersHookIsGuardedInBothTrees(t *testing.T) {
	t.Parallel()
	in := func(list []*analysis.Analyzer) bool {
		return slices.ContainsFunc(list, func(a *analysis.Analyzer) bool { return a.Name == "newmc" })
	}
	if !in(analyzers.V1) || !in(analyzers.All) {
		t.Errorf("newmc in V1: %v, in All: %v; want it in both", in(analyzers.V1), in(analyzers.All))
	}
}
