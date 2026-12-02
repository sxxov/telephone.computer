package validation_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint/validation"
)

func TestValidation(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), validation.Analyzer,
		"telephone.computer/core/sync", "telephone.computer/server/api")
}
