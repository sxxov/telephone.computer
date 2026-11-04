package sensitive_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/sensitive"
)

func TestSensitive(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), sensitive.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/server/identity/session",
		"telephone.computer/server/ingest",
		"telephone.computer/server/llm",
		"telephone.computer/server/replica",
		"telephone.computer/shared/sensitive",
	)
}
