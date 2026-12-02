package listed_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint/listed"
)

func TestListed(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), listed.Analyzer, "telephone.computer/tools/probe",
		"telephone.computer/tools/cmd/uncached")
}
