package literals_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint/literals"
)

func TestLiterals(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), literals.Analyzer, "telephone.computer/core/sync")
}
