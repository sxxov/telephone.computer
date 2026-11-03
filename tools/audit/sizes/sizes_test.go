package sizes_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/audit/sizes"
)

func TestSizes(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), sizes.Analyzer, "telephone.computer/core/big", "telephone.computer/core/big/gen")
}
