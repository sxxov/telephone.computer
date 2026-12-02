package comments

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
)

// Each shape a what-comment takes is reported, and its near misses, a citation of a locked decision or of the spec
// among them, are not.
func TestComments(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), Analyzer, "notes", "values", "signatures")
}
