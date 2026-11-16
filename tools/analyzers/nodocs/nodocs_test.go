package nodocs_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nodocs"
	"telephone.computer/tools/internal/fixture"
)

func TestNoDocs(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), nodocs.Analyzer, "readsdocs")
}
