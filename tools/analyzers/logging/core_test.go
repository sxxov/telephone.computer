package logging

import (
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// The run on a package that reaches a shared/logging whose Attrs has no Err, as after a rename, fails rather than
// refusing nothing; the run on one that does not reach shared/logging passes. Both are in a second root, whose
// shared/logging is that renamed one, and sink.T keeps what the run reports instead of failing the test.
func TestTheCoreRuleFailsWhenSharedLoggingHasNoErr(t *testing.T) {
	t.Parallel()
	run := &sink.T{TB: t}
	analysistest.Run(run, fixture.PrepareListed(t, filepath.Join(analysistest.TestData(), "noerr")), Analyzer,
		scope.Root+"/core/client", scope.Root+"/core/alone")
	reports := run.End()
	want := scope.Logging + " declares no Attrs.LogErr: " + reach.ErrNoMethod.Error()
	if len(reports) != 1 || !strings.Contains(reports[0], scope.Root+"/core/client: ") ||
		!strings.HasSuffix(reports[0], want) {
		t.Errorf("the run over a shared/logging with no Attrs.LogErr reported %q; want one report, core/client's: %s",
			reports, want)
	}
}
