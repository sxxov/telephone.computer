package scope

import (
	"path"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
)

// Confine returns a, made to read only what lint.yml's rule of its name in analyzers reaches (Rule.Reaches): it skips
// a package with no file there, the build's or another's, and drops a finding in a file outside it or one an exclude
// entry spares (Rule.Spares). Every analyzer of ours is declared through it, so a rule's scope is the file's, in
// analysistest as in the check.
func Confine(a *analysis.Analyzer) *analysis.Analyzer { return confine(Lint.Analyzers, a) }

// ConfineMetric returns the audit's metric a, confined as Confine does by lint.yml's rule of its name in audit.
func ConfineMetric(a *analysis.Analyzer) *analysis.Analyzer { return confine(Lint.Audit, a) }

// confine returns a, confined by its rule in rules.
func confine(rules map[string]Rule, a *analysis.Analyzer) *analysis.Analyzer {
	run := a.Run
	a.Run = func(pass *analysis.Pass) (any, error) {
		rule := rules[a.Name]
		names := slices.Concat(pass.IgnoredFiles, pass.OtherFiles)
		for _, file := range pass.Files {
			names = append(names, pass.Fset.Position(file.Package).Filename)
		}
		folder := ShortenPath(strings.TrimSuffix(pass.Pkg.Path(), "_test"))
		if !slices.ContainsFunc(names, func(name string) bool {
			return rule.Reaches(path.Join(folder, filepath.Base(name)))
		}) {
			return nil, nil
		}
		report := pass.Report
		pass.Report = func(d analysis.Diagnostic) {
			if file := FindFile(pass, d.Pos); rule.Reaches(file) && !rule.Spares(file, d.Message) {
				report(d)
			}
		}
		return run(pass)
	}
	return a
}
