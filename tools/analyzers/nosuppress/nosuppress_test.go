package nosuppress_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nosuppress"
)

func TestNoSuppress(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), nosuppress.Analyzer,
		"telephone.computer/server/suppress", "telephone.computer/shared/gen/suppress")
}
