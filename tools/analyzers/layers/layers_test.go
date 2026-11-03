package layers_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/layers"
)

func TestLayers(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), layers.Analyzer,
		"telephone.computer/shared/limits",
		"telephone.computer/core/store",
		"telephone.computer/server/authz",
		"telephone.computer/server/memories",
		"telephone.computer/shared/httpstub",
		"telephone.computer/tools/audit",
	)
}
