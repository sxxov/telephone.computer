package nounsafe_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nounsafe"
	"telephone.computer/tools/internal/fixture"
)

func TestNoUnsafe(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), nounsafe.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/server/store",
		"telephone.computer/server/spoof",
		"telephone.computer/shared/digest",
		"telephone.computer/shared/limits",
		"telephone.computer/shared/gen/api",
		"telephone.computer/core/media",
		"telephone.computer/core/store",
		"telephone.computer/server/asm",
		"telephone.computer/core/clock",
		"telephone.computer/tools/probe",
	)
}
