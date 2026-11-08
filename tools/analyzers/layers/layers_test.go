package layers_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/layers"
	"telephone.computer/tools/internal/scope"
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
		"telephone.computer/shared/gen/api/v1/apiv1connect",
		"telephone.computer/server/api/gen/api/v1/apiv1server",
		"telephone.computer/server/api",
		"telephone.computer/server/services",
		"telephone.computer/server/fakeserver",
		"telephone.computer/core/client",
		"telephone.computer/tools/debug",
		"telephone.computer/evals",
		"telephone.computer/core/networks/whatsapp",
		"telephone.computer/core/replay/cmd/review",
	)
}

// Under the recorder tag a file that needs the tag may import core/replay, and one that a release build could also
// compile may not. The build is the recorder build's, as the check's recorder configuration runs it.
func TestLayersUnderTheRecorderTag(t *testing.T) {
	t.Setenv("GOFLAGS", "-tags="+scope.RecorderTag)
	analysistest.Run(t, analysistest.TestData(), layers.Analyzer, "telephone.computer/core/networks/recorded")
}
