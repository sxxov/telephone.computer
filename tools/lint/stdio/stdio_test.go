package stdio_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint/stdio"
)

func TestNoStdio(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), stdio.Analyzer,
		"telephone.computer/core/chat",
		"telephone.computer/core/cmd/tool",
		"telephone.computer/core/api/gen/core",
		"telephone.computer/shared/text",
		"telephone.computer/server/api",
	)
}
