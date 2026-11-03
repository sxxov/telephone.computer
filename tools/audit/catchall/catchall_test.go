package catchall_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/audit/catchall"
)

func TestCatchall(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), catchall.Analyzer, "telephone.computer/server/jobs",
		"telephone.computer/server/deferred")
}
