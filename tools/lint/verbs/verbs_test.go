package verbs

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// Each banned shape is reported (names), each mechanical exemption passes and its near miss does not (exempt,
// command), and a generated file is not judged where a hand-written one beside it is.
func TestVerbs(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), Analyzer,
		"names", "exempt", "nofmt", "command", "telephone.computer/core/store/gen")
}

func TestAKeptNameIsKeptInItsFileAlone(t *testing.T) {
	t.Parallel()
	analyzer := newAnalyzer(lint.LexiconText, scope.Rule{Keep: []scope.Kept{
		{Name: "chatOf", Path: "kept/kept.go", Why: "the owner's"}, {Name: "title", Path: "kept/kept.go", Why: "the owner's"},
	}})
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), analyzer, "kept")
}
