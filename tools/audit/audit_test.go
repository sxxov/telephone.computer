package audit_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/tools/audit"
)

// TestEveryMetricIsOn is the meta-test: each metric package beside this one is counted, under its own name.
func TestEveryMetricIsOn(t *testing.T) {
	t.Parallel()
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	var packages []string
	for _, entry := range entries {
		if entry.IsDir() {
			packages = append(packages, entry.Name())
		}
	}
	var on []string
	for _, analyzer := range audit.All {
		on = append(on, analyzer.Name)
	}
	slices.Sort(on)
	if !slices.Equal(packages, on) {
		t.Fatalf("metric packages %v, but All counts %v: add each to audit.All under its package's name", packages, on)
	}
}

func TestCarriedPatches(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	if patches, err := audit.CarriedPatches(root); err != nil || len(patches) != 0 {
		t.Fatalf("no folder: %v, %v; want none", patches, err)
	}
	dir := filepath.Join(root, audit.Patches)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"0001-whatsmeow-lid.patch", "README.md"} {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if patches, err := audit.CarriedPatches(root); err != nil || !slices.Equal(patches, []string{"0001-whatsmeow-lid.patch"}) {
		t.Fatalf("CarriedPatches = %v, %v; want the one .patch file", patches, err)
	}
}
