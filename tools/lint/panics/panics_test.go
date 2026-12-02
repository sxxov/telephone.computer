package panics

import (
	"path/filepath"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
)

// The fixture runs in the recorder build, which compiles every file the rule holds: core/replay's, held in every
// build, and the tap only that build compiles. Its findings are held to the `// want` marks in every Go file of it: a
// constant of a basic type passes, whether written out, named, joined from constants or of an alias; a constant of a
// named type with an Error method is found, as is a value made at run time, an error among them; a test's panic and a
// panic in a file every build compiles are not the recorder's.
func TestFixture(t *testing.T) {
	t.Parallel()
	dir := fixture.PrepareListed(t, filepath.Join("testdata", "core"))
	marks, err := driver.ReadMarks(dir, ".go", driver.SlashMark)
	if err != nil {
		t.Fatal(err)
	}
	findings, err := driver.Run(dir, driver.MakeFixtureEnv("-mod=mod", "-tags="+scope.RecorderTag),
		[]*analysis.Analyzer{Analyzer}, "./...")
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range marks.Compare(findings) {
		t.Error(problem)
	}
}
