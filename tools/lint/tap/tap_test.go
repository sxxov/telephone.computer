package tap

import (
	"path/filepath"
	"regexp"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
)

var wantPattern = regexp.MustCompile("// want `([^`]*)`")

// TestFixtures runs the analyzer on each fixture module (v1's runtime, v1's runtime untagged, and v3's core), in the
// builds with and without the recorder tag, and holds its findings to the `// want` marks in every Go file of the
// fixture, those the loaded build leaves out included (analysistest reads those only for its own analyzers): the same
// findings whichever build is type-checked.
func TestTap(t *testing.T) {
	for _, module := range []string{"runtime", "untagged", "core"} {
		for _, tags := range []string{"", Tag} {
			t.Run(module+"/tags="+tags, func(t *testing.T) {
				dir := fixture.PrepareListed(t, filepath.Join("testdata", module))
				marks, err := driver.ReadMarks(dir, ".go", wantPattern)
				if err != nil {
					t.Fatal(err)
				}
				env := driver.MakeFixtureEnv("-mod=mod", "-tags="+tags) // the tags pick the build type-checked
				findings, err := driver.Run(dir, env, []*analysis.Analyzer{Analyzer}, "./...")
				if err != nil {
					t.Fatal(err)
				}
				for _, problem := range marks.Compare(findings) {
					t.Error(problem)
				}
			})
		}
	}
}
