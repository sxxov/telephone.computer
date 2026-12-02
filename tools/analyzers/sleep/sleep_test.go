package sleep_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/sleep"
	"telephone.computer/tools/internal/fixture"
)

func TestNoSleep(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), sleep.Analyzer, "sleeps")
}
