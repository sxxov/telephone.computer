package networkname_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/networkname"
	"telephone.computer/tools/internal/fixture"
)

func TestNetworkName(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), networkname.Analyzer,
		"telephone.computer/core/sync",
		"telephone.computer/core/networks/whatsapp",
		"telephone.computer/core/replay",
		"telephone.computer/core/harness/phone",
		"telephone.computer/shared/gen/api",
	)
}
