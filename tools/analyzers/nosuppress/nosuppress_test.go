package nosuppress_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nosuppress"
	"telephone.computer/tools/internal/fixture"
)

func TestNoSuppress(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), nosuppress.Analyzer,
		"telephone.computer/server/suppress", "telephone.computer/shared/gen/suppress")
}
