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

// The run on a package that reaches a zerolog with no New and no Logger.Hook, and a zeroconfig with no Config.Compile
// and no WriterConfig.Compile, as after renames, fails with each rather than refusing nothing; the run on one that
// reaches neither passes. Both are in a second root, and sink.T keeps what the run reports instead of failing the
// test.
func TestTheZerologRuleFailsWhenWhatItRefusesIsMissing(t *testing.T) {
	t.Parallel()
	run := &sink.T{TB: t}
	analysistest.Run(run, fixture.PrepareListed(t, filepath.Join(analysistest.TestData(), "missing")), Analyzer,
		scope.Root+"/core/bridge", scope.Root+"/core/alone")
	reports := run.End()
	if len(reports) != 1 || !strings.Contains(reports[0], scope.Root+"/core/bridge: ") {
		t.Fatalf("the run over a zerolog and a zeroconfig missing what the rule refuses reported %q; want one report, "+
			"core/bridge's", reports)
	}
	for _, missing := range []string{
		zerologPath + " declares no New",
		zerologPath + " declares no Logger.Hook",
		zeroconfigPath + " declares no Config.Compile",
		zeroconfigPath + " declares no WriterConfig.Compile",
	} {
		if want := missing + ": " + reach.ErrNoMethod.Error(); !strings.Contains(reports[0], want) {
			t.Errorf("the run reported %q; want it to say %s", reports[0], want)
		}
	}
}
