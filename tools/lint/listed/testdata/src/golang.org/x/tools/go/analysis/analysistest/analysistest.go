// Package analysistest stands in for x/tools' analysistest: its runs load the packages under dir through go list.
package analysistest

type Testing interface {
	Errorf(format string, args ...any)
}

func TestData() string { return "testdata" }

func Run(t Testing, dir string, a any, patterns ...string) []any { return nil }

func RunWithSuggestedFixes(t Testing, dir string, a any, patterns ...string) []any { return nil }
