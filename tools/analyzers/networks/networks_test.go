package networks_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/networks"
	"telephone.computer/tools/internal/fixture"
)

func TestNetworkName(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), networks.Analyzer,
		"telephone.computer/core/sync",
		"telephone.computer/core/networks/whatsapp",
		"telephone.computer/core/replay",
		"telephone.computer/core/harness/phone",
		"telephone.computer/shared/gen/api",
	)
}
