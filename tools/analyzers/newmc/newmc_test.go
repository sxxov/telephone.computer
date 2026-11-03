package newmc

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"regexp"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/driver"
)

var want = regexp.MustCompile("// want `([^`]*)`")

// TestFixtures runs the analyzer on each fixture module, in the builds with and without the recorder tag, and holds
// its findings to the `// want` marks in every Go file of the fixture, those the loaded build leaves out included
// (analysistest reads those only for its own analyzers): the same findings whichever build is type-checked.
func TestFixtures(t *testing.T) {
	for _, module := range []string{"runtime", "untagged"} {
		for _, tags := range []string{"", Tag} {
			t.Run(module+"/tags="+tags, func(t *testing.T) {
				dir := filepath.Join("testdata", module)
				marks, err := driver.ReadMarks(dir, ".go", want)
				if err != nil {
					t.Fatal(err)
				}
				env := driver.FixtureEnv("-mod=mod", "-tags="+tags) // the tags pick the build type-checked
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

func TestRequiresTag(t *testing.T) {
	cases := map[string]bool{
		"//go:build recorder":                                   true,
		"//go:build recorder && !fake":                          true,
		"//go:build ios && recorder":                            true,
		"//go:build (recorder && ios) || (android && recorder)": true,
		"//go:build recorder || fake":                           false,
		"//go:build !fake":                                      false,
		"//go:build !recorder":                                  false,
		"//go:build ios || !recorder":                           false,
		"// recorder":                                           false,
	}
	for line, wantTagged := range cases {
		file, err := parser.ParseFile(token.NewFileSet(), "f.go", line+"\n\npackage f\n", parser.ParseComments)
		if err != nil {
			t.Fatal(err)
		}
		if got := requiresTag(file); got != wantTagged {
			t.Errorf("requiresTag(%q) = %v; want %v", line, got, wantTagged)
		}
	}
	if requiresTag(&ast.File{}) {
		t.Error("a file with no constraint requires the tag")
	}
}
