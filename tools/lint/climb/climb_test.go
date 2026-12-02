package climb_test

import (
	"path/filepath"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint/climb"
)

// TestNoClimb runs the analyzer through the check's own driver, which gives each pass its module, on a fixture tools
// module and on a core module beside it, whose tests may climb: every finding is marked, and every mark is found.
func TestNoClimb(t *testing.T) {
	t.Parallel()
	for _, module := range []string{"tools", "core"} {
		t.Run(module, func(t *testing.T) {
			t.Parallel()
			dir := fixture.PrepareListed(t, filepath.Join("testdata", module))
			marks, err := driver.ReadMarks(dir, ".go", driver.SlashMark)
			if err != nil {
				t.Fatal(err)
			}
			findings, err := driver.Run(dir, driver.MakeFixtureEnv("-mod=mod"), []*analysis.Analyzer{climb.Analyzer}, "./...")
			if err != nil {
				t.Fatal(err)
			}
			for _, problem := range marks.Compare(findings) {
				t.Error(problem)
			}
		})
	}
}
