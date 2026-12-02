package interceptors_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/interceptors"
	"telephone.computer/tools/internal/fixture"
)

func TestInterceptors(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), interceptors.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/core/client",
		"telephone.computer/tools/debug",
	)
}
