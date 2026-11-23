package validateonce_test

import (
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/tools/analyzers/validateonce"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

func TestValidateOnce(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.Listed(t, analysistest.TestData()), validateonce.Analyzer,
		"telephone.computer/core/core",
		"telephone.computer/core/start",
		"telephone.computer/core/notes",
		"telephone.computer/core/notes/gen",
		"telephone.computer/server/api",
		"telephone.computer/server/cmd/serve",
		"telephone.computer/server/config",
		"telephone.computer/server/ingest",
		"telephone.computer/shared/direct",
		"telephone.computer/shared/harness/stub",
		"telephone.computer/server/proc",
		"telephone.computer/tools/probe",
	)
}

// The run on a package that reaches a markup whose HTML has no Scan, as after a rename, fails rather than refusing
// nothing; the run on one that reaches no markup passes. Both are in a second root, and sink.T keeps what the run
// reports instead of failing the test.
func TestTheMarkupRuleFailsWhenMarkupHasNoScan(t *testing.T) {
	t.Parallel()
	run := &sink.T{TB: t}
	analysistest.Run(run, fixture.Listed(t, filepath.Join(analysistest.TestData(), "noscan")), validateonce.Analyzer,
		scope.Root+"/core/notes", scope.Root+"/core/alone")
	reports := run.End()
	want := scope.Root + "/core/bridge/markup declares no HTML.Scan: " + reach.ErrNoMethod.Error()
	if len(reports) != 1 || !strings.Contains(reports[0], scope.Root+"/core/notes: ") ||
		!strings.HasSuffix(reports[0], want) {
		t.Errorf("the run over a markup with no HTML.Scan reported %q; want one report, core/notes's: %s", reports, want)
	}
}
