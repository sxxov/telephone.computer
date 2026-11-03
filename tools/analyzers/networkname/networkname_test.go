package networkname_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/networkname"
)

func TestNetworkName(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), networkname.Analyzer,
		"telephone.computer/core/sync",
		"telephone.computer/core/networks/whatsapp",
		"telephone.computer/shared/gen/api",
	)
}
