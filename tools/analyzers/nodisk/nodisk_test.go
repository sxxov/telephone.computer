package nodisk_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nodisk"
)

func TestNoDisk(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), nodisk.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/server/ingest",
		"telephone.computer/server/llm",
		"telephone.computer/shared/direct",
	)
}
