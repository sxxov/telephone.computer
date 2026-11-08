package logging_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/logging"
)

func TestLogging(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), logging.Analyzer,
		"telephone.computer/server/notes",
		"telephone.computer/server/notes/gen",
		"telephone.computer/server/logging",
		"telephone.computer/server/api/apitest",
		"telephone.computer/core/client",
	)
}
