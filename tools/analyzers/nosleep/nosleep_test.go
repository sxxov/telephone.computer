package nosleep_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nosleep"
	"telephone.computer/tools/internal/fixture"
)

func TestNoSleep(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), nosleep.Analyzer, "sleeps")
}
