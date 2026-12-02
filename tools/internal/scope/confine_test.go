package scope

import (
	"path/filepath"
	"regexp"
	"sync"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
)

// A confined rule reads only the packages its paths reach, and of what it finds there keeps only what no exclude entry
// spares, by path or by message.
func TestConfineReadsWhatItsRuleReachesLessWhatItSpares(t *testing.T) {
	t.Parallel()
	var read sync.Map
	rules := map[string]Rule{"probe": {
		Paths: []Glob{"server"},
		Exclude: []Exclusion{
			{Path: "server/inside/spared.go", Why: "a file of its own"},
			{Text: ExclusionText{Regexp: regexp.MustCompile(`^found in quiet\.go$`)}, Why: "a message of its own"},
		},
	}}
	probe := confine(rules, &analysis.Analyzer{
		Name: "probe",
		Doc:  "reports each file it reads",
		Run: func(pass *analysis.Pass) (any, error) {
			read.Store(pass.Pkg.Path(), true)
			for _, file := range pass.Files {
				pass.Reportf(file.Package, "found in %s", filepath.Base(pass.Fset.Position(file.Package).Filename))
			}
			return nil, nil
		},
	})
	analysistest.Run(t, fixture.PrepareListed(t, filepath.Join(analysistest.TestData(), "confine")), probe,
		"telephone.computer/server/inside", "telephone.computer/core/outside")
	if _, ok := read.Load("telephone.computer/core/outside"); ok {
		t.Error("the rule read core/outside, which its paths do not reach")
	}
	if _, ok := read.Load("telephone.computer/server/inside"); !ok {
		t.Error("the rule did not read server/inside, which its paths reach")
	}
}
