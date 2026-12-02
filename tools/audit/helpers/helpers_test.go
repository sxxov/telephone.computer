package helpers_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/audit/helpers"
	"telephone.computer/tools/internal/fixture"
)

func TestHelpers(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), helpers.Analyzer, "telephone.computer/core/store",
		"telephone.computer/shared/harness/templates", "telephone.computer/tools/internal/fixture")
}
