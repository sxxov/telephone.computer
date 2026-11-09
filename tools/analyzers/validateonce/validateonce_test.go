package validateonce_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/validateonce"
)

func TestValidateOnce(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), validateonce.Analyzer,
		"telephone.computer/core/start",
		"telephone.computer/core/notes",
		"telephone.computer/core/notes/gen",
		"telephone.computer/server/api",
		"telephone.computer/server/cmd/serve",
		"telephone.computer/server/config",
		"telephone.computer/server/ingest",
		"telephone.computer/shared/direct",
		"telephone.computer/shared/httpstub",
		"telephone.computer/server/proc",
		"telephone.computer/tools/probe",
	)
}
