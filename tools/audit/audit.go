// Package audit lists the audit's metrics (RFC 11.5), each an analyzer in a subdirectory. tools/cmd/audit runs All
// against the shrink-only baseline tools/baselines/audit.txt, and reports the carried-patch count beside them. The
// meta-test fails when a metric is missing from All.
package audit

import (
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/audit/catchall"
	"telephone.computer/tools/audit/helpers"
	"telephone.computer/tools/audit/literals"
	"telephone.computer/tools/audit/mappers"
	"telephone.computer/tools/audit/reimpl"
	"telephone.computer/tools/audit/sizes"
	"telephone.computer/tools/audit/validation"
)

// All is every metric the audit counts.
var All = []*analysis.Analyzer{
	catchall.Analyzer,
	helpers.Analyzer,
	literals.Analyzer,
	mappers.Analyzer,
	reimpl.Analyzer,
	sizes.Analyzer,
	validation.Analyzer,
}

// Patches is the folder of carried upstream patches (third_party/LICENSING.md).
const Patches = "third_party/patches"

// CarriedPatches returns the patch files carried under root's Patches folder; a missing folder carries none.
func CarriedPatches(root string) ([]string, error) {
	entries, err := os.ReadDir(filepath.Join(root, Patches))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var patches []string
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".patch") {
			patches = append(patches, entry.Name())
		}
	}
	return patches, nil
}
