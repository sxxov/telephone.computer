package connecterror_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/connecterror"
	"telephone.computer/tools/internal/fixture"
)

func TestConnectError(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), connecterror.Analyzer,
		"telephone.computer/server/refusals", "telephone.computer/tools/refusals")
}
