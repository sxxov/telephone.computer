// Package analyzers lists the repository's own Go analyzers. Every analyzer in a subdirectory, or in one of
// tools/lint, belongs in All or V1, and tools/cmd/analyze runs each in the check; the meta-test fails when one is
// missing.
package analyzers

import (
	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/analyzers/connecterror"
	"telephone.computer/tools/analyzers/content"
	"telephone.computer/tools/analyzers/guardedtable"
	"telephone.computer/tools/analyzers/interceptors"
	"telephone.computer/tools/analyzers/layers"
	"telephone.computer/tools/analyzers/listed"
	"telephone.computer/tools/analyzers/logging"
	"telephone.computer/tools/analyzers/networkname"
	"telephone.computer/tools/analyzers/newmc"
	"telephone.computer/tools/analyzers/noclimb"
	"telephone.computer/tools/analyzers/nodisk"
	"telephone.computer/tools/analyzers/nodocs"
	"telephone.computer/tools/analyzers/nosleep"
	"telephone.computer/tools/analyzers/nostdio"
	"telephone.computer/tools/analyzers/nosuppress"
	"telephone.computer/tools/analyzers/nounsafe"
	"telephone.computer/tools/analyzers/recorderpanic"
	"telephone.computer/tools/analyzers/sensitive"
	"telephone.computer/tools/analyzers/upstream"
	"telephone.computer/tools/analyzers/validateonce"
	"telephone.computer/tools/lint/verbs"
)

// All is every analyzer the check runs over the root go.work's modules.
var All = []*analysis.Analyzer{
	connecterror.Analyzer,
	content.Analyzer,
	guardedtable.Analyzer,
	interceptors.Analyzer,
	layers.Analyzer,
	listed.Analyzer,
	logging.Analyzer,
	networkname.Analyzer,
	newmc.Analyzer,
	noclimb.Analyzer,
	nodisk.Analyzer,
	nodocs.Analyzer,
	nosleep.Analyzer,
	nostdio.Analyzer,
	nosuppress.Analyzer,
	nounsafe.Analyzer,
	recorderpanic.Analyzer,
	sensitive.Analyzer,
	upstream.Analyzer,
	validateonce.Analyzer,
	verbs.Analyzer,
}

// V1 are the analyzers that hold v1's connector runtime (packages/go.work), which is frozen but still ships: rules
// that guard the owner's build, not v3's shape. newmc is in both, since each tree holds a recorder's tap until v1's
// cutover.
var V1 = []*analysis.Analyzer{
	newmc.Analyzer,
}
