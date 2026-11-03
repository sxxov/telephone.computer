package nounsafe_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nounsafe"
)

func TestNoUnsafe(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), nounsafe.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/shared/limits",
		"telephone.computer/shared/gen/api",
		"telephone.computer/core/store",
	)
}
