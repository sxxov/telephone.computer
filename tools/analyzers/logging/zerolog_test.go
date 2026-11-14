package logging

import (
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/shared/logtest"
	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// The run on a package that reaches a zerolog whose Logger has no Hook, as after a rename, fails rather than refusing
// nothing; the run on one that reaches no zerolog passes. Both are in a second root, and logtest.T keeps what the run
// reports instead of failing the test.
func TestTheZerologRuleFailsWhenZerologHasNoHook(t *testing.T) {
	t.Parallel()
	run := &logtest.T{TB: t}
	analysistest.Run(run, filepath.Join(analysistest.TestData(), "nohook"), Analyzer,
		scope.Root+"/core/bridge", scope.Root+"/core/alone")
	reports := run.End()
	want := zerologPath + " declares no Logger.Hook: " + reach.ErrNoMethod.Error()
	if len(reports) != 1 || !strings.Contains(reports[0], scope.Root+"/core/bridge: ") ||
		!strings.HasSuffix(reports[0], want) {
		t.Errorf("the run over a zerolog with no Logger.Hook reported %q; want one report, core/bridge's: %s",
			reports, want)
	}
}
