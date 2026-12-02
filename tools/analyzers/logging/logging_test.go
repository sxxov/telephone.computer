package logging_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/logging"
	"telephone.computer/tools/internal/fixture"
)

func TestLogging(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), logging.Analyzer,
		"telephone.computer/server/notes",
		"telephone.computer/server/notes/gen",
		"telephone.computer/shared/logging",
		"telephone.computer/server/harness/endpoint",
		"telephone.computer/core/client",
		"telephone.computer/core/client/gen",
		"telephone.computer/shared/errs",
		"telephone.computer/core/bridge",
		"telephone.computer/server/logs",
		"telephone.computer/tools/run",
	)
}
