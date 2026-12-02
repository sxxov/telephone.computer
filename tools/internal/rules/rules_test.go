package rules_test

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/rules"
)

// lint is the folder of our rules, one package each.
const lint = "../../lint"

// TestEveryAnalyzerIsOn is the meta-test: each rule's package in tools/lint that declares an Analyzer is switched on
// under its own name, as an analyzer the check runs (Analyzers or V1) or a metric the audit counts (Metrics), never
// both; and each switched on is such a package. The rest of tools/lint are arch tests, which go test runs.
func TestEveryAnalyzerIsOn(t *testing.T) {
	t.Parallel()
	entries, err := os.ReadDir(lint)
	if err != nil {
		t.Fatal(err)
	}
	var declared []string
	for _, entry := range entries {
		if entry.IsDir() && declaresAnalyzer(t, filepath.Join(lint, entry.Name())) {
			declared = append(declared, entry.Name())
		}
	}
	checks, metrics := listNames(slices.Concat(rules.Analyzers, rules.V1)), listNames(rules.Metrics)
	for _, name := range checks {
		if slices.Contains(metrics, name) {
			t.Errorf("%s is both an analyzer the check runs and a metric the audit counts; keep it in one", name)
		}
	}
	if on := slices.Sorted(slices.Values(slices.Concat(checks, metrics))); !slices.Equal(declared, on) {
		t.Fatalf("packages declaring an Analyzer %v, but Analyzers, V1 and Metrics switch on %v: add each to "+
			"rules.Analyzers or rules.Metrics under its package's name", declared, on)
	}
}

// The recorder's hook is guarded in both trees, each of which holds a tap until v1's cutover: v3's in the WhatsApp
// network package, v1's in its connector runtime.
func TestTheRecordersHookIsGuardedInBothTrees(t *testing.T) {
	t.Parallel()
	in := func(list []*analysis.Analyzer) bool {
		return slices.ContainsFunc(list, func(a *analysis.Analyzer) bool { return a.Name == "tap" })
	}
	if !in(rules.V1) || !in(rules.Analyzers) {
		t.Errorf("tap in V1: %v, in Analyzers: %v; want it in both", in(rules.V1), in(rules.Analyzers))
	}
}

// listNames returns the names of analyzers, each once.
func listNames(analyzers []*analysis.Analyzer) []string {
	var names []string
	for _, analyzer := range analyzers {
		if !slices.Contains(names, analyzer.Name) {
			names = append(names, analyzer.Name)
		}
	}
	return names
}

// declaresAnalyzer reports whether the package in dir declares a package-level Analyzer in a file other than a test.
func declaresAnalyzer(t *testing.T, dir string) bool {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		syntax, err := parser.ParseFile(token.NewFileSet(), file, nil, parser.SkipObjectResolution)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range syntax.Decls {
			if gen, ok := decl.(*ast.GenDecl); ok && gen.Tok == token.VAR && slices.ContainsFunc(gen.Specs,
				func(spec ast.Spec) bool {
					return slices.ContainsFunc(spec.(*ast.ValueSpec).Names, func(name *ast.Ident) bool {
						return name.Name == "Analyzer"
					})
				}) {
				return true
			}
		}
	}
	return false
}
