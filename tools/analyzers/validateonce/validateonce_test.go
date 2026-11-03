package validateonce_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/validateonce"
)

func TestValidateOnce(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), validateonce.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/server/ingest",
		"telephone.computer/shared/httpstub",
	)
}
