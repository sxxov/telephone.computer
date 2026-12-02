package upstream_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/upstream"
	"telephone.computer/tools/internal/fixture"
)

func TestUpstream(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), upstream.Analyzer,
		"telephone.computer/core/bridge",
		"telephone.computer/core/networks/whatsapp",
		"telephone.computer/core/networks/whatsapp/tap",
		"telephone.computer/core/harness/phone",
		"telephone.computer/core/replay",
	)
}
