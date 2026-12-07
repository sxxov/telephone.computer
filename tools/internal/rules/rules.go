// Package rules lists the analyzers of tools/lint by what runs them: tools/cmd/analyze runs Analyzers in the check (V1
// over v1's connector runtime), and tools/cmd/audit counts Metrics (RFC 11.5); tools/cmd/analyze, tools/cmd/audit
// and tools/cmd/accessibility each run theirs as a Check, which fails on any finding. The meta-test fails when a rule
// of tools/lint that declares an analyzer is in neither.
package rules

import (
	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/lint/boundary"
	"telephone.computer/tools/lint/bypass"
	"telephone.computer/tools/lint/catchall"
	"telephone.computer/tools/lint/climb"
	"telephone.computer/tools/lint/comments"
	"telephone.computer/tools/lint/content"
	"telephone.computer/tools/lint/disk"
	"telephone.computer/tools/lint/files"
	"telephone.computer/tools/lint/helpers"
	"telephone.computer/tools/lint/interceptors"
	"telephone.computer/tools/lint/layers"
	"telephone.computer/tools/lint/listed"
	"telephone.computer/tools/lint/literals"
	"telephone.computer/tools/lint/logging"
	"telephone.computer/tools/lint/mappers"
	"telephone.computer/tools/lint/networks"
	"telephone.computer/tools/lint/packages"
	"telephone.computer/tools/lint/panics"
	"telephone.computer/tools/lint/places"
	"telephone.computer/tools/lint/prose"
	"telephone.computer/tools/lint/refusals"
	"telephone.computer/tools/lint/reimpl"
	"telephone.computer/tools/lint/sensitive"
	"telephone.computer/tools/lint/sleep"
	"telephone.computer/tools/lint/stdio"
	"telephone.computer/tools/lint/suppress"
	"telephone.computer/tools/lint/tables"
	"telephone.computer/tools/lint/tap"
	"telephone.computer/tools/lint/upstream"
	"telephone.computer/tools/lint/validation"
	"telephone.computer/tools/lint/verbs"
)

// Analyzers is every analyzer the check runs over the root go.work's modules.
var Analyzers = []*analysis.Analyzer{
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

// Metrics is every metric the audit counts.
var Metrics = []*analysis.Analyzer{
	catchall.Analyzer,
	helpers.Analyzer,
	literals.Analyzer,
	mappers.Analyzer,
	reimpl.Analyzer,
	validation.Analyzer,
}
