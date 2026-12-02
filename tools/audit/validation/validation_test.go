package validation_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/audit/validation"
	"telephone.computer/tools/internal/fixture"
)

func TestValidation(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), validation.Analyzer,
		"telephone.computer/core/sync", "telephone.computer/server/api")
}
