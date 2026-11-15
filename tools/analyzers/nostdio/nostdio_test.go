package nostdio_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nostdio"
)

func TestNoStdio(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), nostdio.Analyzer,
		"telephone.computer/core/chat",
		"telephone.computer/core/cmd/tool",
		"telephone.computer/core/api/gen/core",
		"telephone.computer/shared/text",
		"telephone.computer/server/api",
	)
}
