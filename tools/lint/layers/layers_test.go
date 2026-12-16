package layers_test

import (
	"path/filepath"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint/layers"
)

func TestLayers(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), layers.Analyzer,
		"telephone.computer/shared/limits",
		"telephone.computer/core/store",
		"telephone.computer/server/authz",
		"telephone.computer/server/memories",
		"telephone.computer/shared/harness/stub",
		"telephone.computer/tools/audit",
		"telephone.computer/shared/gen/api/v1/apiv1connect",
		"telephone.computer/server/api/gen/api/v1/apiv1server",
		"telephone.computer/server/api",
		"telephone.computer/server/services",
		"telephone.computer/server/fakeserver",
		"telephone.computer/core/client",
		"telephone.computer/tools/debug",
		"telephone.computer/evals",
		"telephone.computer/core/networks/whatsapp",
		"telephone.computer/core/replay/cmd/review",
		"telephone.computer/core/harness/recordings",
	)
}

// TestTheRecorderFixtureFindsTheSameInEveryBuild runs the analyzer on the recorder fixture module, in the builds with
// neither tag, the recorder tag and the replay tag, and holds its findings to the marks in every Go file of the
// fixture, those the loaded build leaves out included: a file that needs the recorder or the replay tag may import
// core/replay, and one a release build could also compile may not, whichever build is type-checked.
func TestTheRecorderFixtureFindsTheSameInEveryBuild(t *testing.T) {
	t.Parallel()
	for _, tags := range []string{"", scope.RecorderTag, scope.ReplayTag} {
		t.Run("tags="+tags, func(t *testing.T) {
			t.Parallel()
			dir := fixture.PrepareListed(t, filepath.Join("testdata", "recorder"))
			marks, err := driver.ReadMarks(dir, ".go", driver.SlashMark)
			if err != nil {
				t.Fatal(err)
			}
			env := driver.MakeFixtureEnv("-mod=mod", "-tags="+tags) // the tags pick the build type-checked
			findings, err := driver.Run(dir, env, []*analysis.Analyzer{layers.Analyzer}, "./...")
			if err != nil {
				t.Fatal(err)
			}
			for _, problem := range marks.Compare(findings) {
				t.Error(problem)
			}
		})
	}
}
