// Package analyzers lists the repository's own Go analyzers. Every analyzer in a subdirectory, or in one of
// tools/lint, belongs in All or V1, and tools/cmd/analyze runs each in the check; the meta-test fails when one is
// missing.
package analyzers

import (
	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/analyzers/boundary"
	"telephone.computer/tools/analyzers/bypass"
	"telephone.computer/tools/analyzers/climb"
	"telephone.computer/tools/analyzers/content"
	"telephone.computer/tools/analyzers/disk"
	"telephone.computer/tools/analyzers/interceptors"
	"telephone.computer/tools/analyzers/layers"
	"telephone.computer/tools/analyzers/listed"
	"telephone.computer/tools/analyzers/logging"
	"telephone.computer/tools/analyzers/networks"
	"telephone.computer/tools/analyzers/panics"
	"telephone.computer/tools/analyzers/places"
	"telephone.computer/tools/analyzers/prose"
	"telephone.computer/tools/analyzers/refusals"
	"telephone.computer/tools/analyzers/sensitive"
	"telephone.computer/tools/analyzers/sleep"
	"telephone.computer/tools/analyzers/stdio"
	"telephone.computer/tools/analyzers/suppress"
	"telephone.computer/tools/analyzers/tables"
	"telephone.computer/tools/analyzers/tap"
	"telephone.computer/tools/analyzers/upstream"
	"telephone.computer/tools/lint/comments"
	"telephone.computer/tools/lint/files"
	"telephone.computer/tools/lint/packages"
	"telephone.computer/tools/lint/verbs"
)

// All is every analyzer the check runs over the root go.work's modules.
var All = []*analysis.Analyzer{
	refusals.Analyzer,
	content.Analyzer,
	tables.Analyzer,
	interceptors.Analyzer,
	layers.Analyzer,
	listed.Analyzer,
	logging.Analyzer,
	networks.Analyzer,
	tap.Analyzer,
	climb.Analyzer,
	disk.Analyzer,
	prose.Analyzer,
	sleep.Analyzer,
	stdio.Analyzer,
	suppress.Analyzer,
	bypass.Analyzer,
	panics.Analyzer,
	places.Analyzer,
	sensitive.Analyzer,
	upstream.Analyzer,
	boundary.Analyzer,
	verbs.Analyzer,
	files.Analyzer,
	packages.Analyzer,
	comments.Analyzer,
}

// V1 are the analyzers that hold v1's connector runtime (packages/go.work), which is frozen but still ships: rules
// that guard the owner's build, not v3's shape. tap is in both, since each tree holds a recorder's tap until v1's
// cutover.
var V1 = []*analysis.Analyzer{
	tap.Analyzer,
}
