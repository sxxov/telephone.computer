package nosleep_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nosleep"
)

func TestNoSleep(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), nosleep.Analyzer, "sleeps")
}
