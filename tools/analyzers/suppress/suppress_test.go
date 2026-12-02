package suppress_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/suppress"
	"telephone.computer/tools/internal/fixture"
)

func TestNoSuppress(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), suppress.Analyzer,
		"telephone.computer/server/suppress", "telephone.computer/shared/gen/suppress")
}
