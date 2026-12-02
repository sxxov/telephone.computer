package mappers_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint/mappers"
)

func TestMappers(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), mappers.Analyzer,
		"telephone.computer/server/convert", "telephone.computer/shared/gen/api", "telephone.computer/core/store")
}
