package refusals_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/refusals"
	"telephone.computer/tools/internal/fixture"
)

func TestConnectError(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), refusals.Analyzer,
		"telephone.computer/server/refusals", "telephone.computer/tools/refusals")
}
