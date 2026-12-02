package places

import (
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
)

// The rule reports a path of ours where it is written, and spares words, other modules' paths and a test's cases. It
// runs unconfined: where lint.yml has it apply is scope.Confine's, whose tests hold it.
func TestPathsOfOursAreReportedWhereWritten(t *testing.T) {
	t.Parallel()
	unconfined := &analysis.Analyzer{Name: Analyzer.Name, Doc: Analyzer.Doc, Run: run}
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), unconfined, "written")
}
