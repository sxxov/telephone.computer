package nodocs_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nodocs"
)

func TestNoDocs(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), nodocs.Analyzer, "readsdocs")
}
