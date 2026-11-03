package mappers_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/audit/mappers"
)

func TestMappers(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), mappers.Analyzer,
		"telephone.computer/server/convert", "telephone.computer/shared/gen/api", "telephone.computer/core/store")
}
