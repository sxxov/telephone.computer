package content

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	// The codegen fixture's messages, which the test packages use, so the registry holds their real descriptors.
	_ "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
)

// The test packages are a module (testdata/go.mod and go.work) that imports the codegen fixture's generated Go.
func TestContent(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), Analyzer,
		"telephone.computer/server/notes",
		"telephone.computer/server/notes/gen",
		"telephone.computer/core/client",
		"telephone.computer/tools/debug",
	)
}
