// Package analyzers lists the repository's own Go analyzers. Every analyzer in a subdirectory belongs in All, and
// tools/cmd/analyze runs All in the check; the meta-test fails when one is missing.
package analyzers

import (
	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/analyzers/layers"
	"telephone.computer/tools/analyzers/networkname"
	"telephone.computer/tools/analyzers/nodocs"
	"telephone.computer/tools/analyzers/nosleep"
	"telephone.computer/tools/analyzers/nosuppress"
	"telephone.computer/tools/analyzers/nounsafe"
	"telephone.computer/tools/analyzers/sensitive"
	"telephone.computer/tools/analyzers/upstream"
	"telephone.computer/tools/analyzers/validateonce"
)

// All is every analyzer the check runs.
var All = []*analysis.Analyzer{
	layers.Analyzer,
	networkname.Analyzer,
	nodocs.Analyzer,
	nosleep.Analyzer,
	nosuppress.Analyzer,
	nounsafe.Analyzer,
	sensitive.Analyzer,
	upstream.Analyzer,
	validateonce.Analyzer,
}
