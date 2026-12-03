// Package driver runs analyzers over the packages of a pattern list, tests included, and turns their diagnostics into
// findings that a baseline can hold.
package driver

import (
	"cmp"
	"errors"
	"fmt"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/checker"
	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/internal/baselines"
)

// Run loads patterns in dir with env added to the environment, runs analyzers on every package and its tests, and
// returns their findings once each, in file order, with files relative to dir. A package that does not load is an
// error, never a pass.
func Run(dir string, env []string, analyzers []*analysis.Analyzer, patterns ...string) ([]baselines.Finding, error) {
	// NeedModule gives each pass its package's module (analysis.Pass.Module), which a rule about the module reads.
	mode := packages.LoadSyntax | packages.NeedModule
	config := &packages.Config{Mode: mode, Tests: true, Dir: dir, Env: append(os.Environ(), env...)}
	pkgs, err := packages.Load(config, patterns...)
	if err != nil {
		return nil, err
	}
	var problems []string
	roots := pkgs[:0]
	for _, pkg := range pkgs {
		if strings.HasSuffix(pkg.ID, ".test") { // the generated test main holds no code of ours
			continue
		}
		for _, problem := range pkg.Errors {
			problems = append(problems, problem.Error())
		}
		roots = append(roots, pkg)
	}
	if len(problems) > 0 {
		return nil, fmt.Errorf("packages do not load:\n%s", strings.Join(slices.Compact(slices.Sorted(slices.Values(problems))), "\n"))
	}
	if len(roots) == 0 {
		return nil, fmt.Errorf("%s matches no package", strings.Join(patterns, " "))
	}
	graph, err := checker.Analyze(analyzers, roots, nil)
	if err != nil {
		return nil, err
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	return collectFindings(abs, graph)
}

func collectFindings(dir string, graph *checker.Graph) ([]baselines.Finding, error) {
	type located struct {
		finding  baselines.Finding
		position token.Position
	}
	var errs []error
	var all []located
	for _, act := range graph.Roots {
		if act.Err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", act, act.Err))
			continue
		}
		for _, diagnostic := range act.Diagnostics {
			position := act.Package.Fset.Position(diagnostic.Pos)
			if rel, err := filepath.Rel(dir, position.Filename); err == nil {
				position.Filename = filepath.ToSlash(rel)
			}
			finding := baselines.Finding{
				Key:     baselines.Key{Rule: act.Analyzer.Name, File: position.Filename, Scope: findScope(act.Package, diagnostic.Pos)},
				Pos:     fmt.Sprintf("%s:%d:%d", position.Filename, position.Line, position.Column),
				Message: diagnostic.Message,
			}
			all = append(all, located{finding, position})
		}
	}
	slices.SortFunc(all, func(a, b located) int {
		return cmp.Or(cmp.Compare(a.position.Filename, b.position.Filename), cmp.Compare(a.position.Offset, b.position.Offset),
			cmp.Compare(a.finding.Rule, b.finding.Rule))
	})
	findings := make([]baselines.Finding, len(all))
	for i, item := range all {
		findings[i] = item.finding
	}
	return baselines.MergeDuplicates(findings), errors.Join(errs...) // a package and its test variant share files
}

// findScope names the top-level declaration that holds pos, in whichever of the package's files holds it.
func findScope(pkg *packages.Package, pos token.Pos) string {
	for _, file := range pkg.Syntax {
		if file.FileStart <= pos && pos <= file.FileEnd {
			return baselines.FindScope(file, pos)
		}
	}
	return ""
}
