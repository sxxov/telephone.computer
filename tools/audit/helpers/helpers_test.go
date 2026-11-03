package helpers_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/audit/helpers"
)

func TestHelpers(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), helpers.Analyzer, "telephone.computer/core/store",
		"telephone.computer/shared/sqlitetest", "telephone.computer/tools/internal/fixture")
}
