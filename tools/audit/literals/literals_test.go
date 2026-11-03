package literals_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/audit/literals"
)

func TestLiterals(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), literals.Analyzer, "telephone.computer/core/sync")
}
