// Package audit lists the audit's metrics (RFC 11.5), each an analyzer in a subdirectory. tools/cmd/audit runs All
// against the shrink-only baseline tools/baselines/audit.txt, and reports the carried-patch count beside them. The
// meta-test fails when a metric is missing from All.
package audit

import (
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
