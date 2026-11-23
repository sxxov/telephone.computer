package guardedtable_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/guardedtable"
	"telephone.computer/tools/internal/fixture"
)

func TestGuardedTable(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), guardedtable.Analyzer,
		"telephone.computer/server/spaces",
		"telephone.computer/server/authz",
		"telephone.computer/server/harness/handler",
		"telephone.computer/server/store/control/gen",
		"telephone.computer/shared/other",
		"telephone.computer/tools/x",
	)
}
