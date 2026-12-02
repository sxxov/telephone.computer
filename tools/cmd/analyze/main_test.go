package main

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// lint is the folder of our rules, one package each, and lintPath its import path.
const (
	lint     = "../../lint"
	lintPath = "telephone.computer/tools/lint"
)

// TestEveryFinderIsOn is the meta-test of what the check finds outside the analyzers: each function a rule's package
// in tools/lint declares that finds, from the repository's root, what no analyzer reads (a func(root string)
// ([]baselines.Finding, error)) runs among finders under its package's name, and the analysed rule runs too.
func TestEveryFinderIsOn(t *testing.T) {
	t.Parallel()
	running := map[string]string{}
	for _, f := range finders {
		running[runtime.FuncForPC(reflect.ValueOf(f.find).Pointer()).Name()] = f.rule
	}
	declared := listDeclaredFinders(t)
	if len(declared) == 0 {
		t.Fatal("no rule's package declares a finder; the scan of tools/lint reads nothing")
	}
	for _, name := range declared {
		rule, ok := running[name]
		want := strings.Split(strings.TrimPrefix(name, lintPath+"/"), ".")[0]
		switch {
		case !ok:
			t.Errorf("%s finds outside the builds, but check:analyzers never runs it: add it to finders", name)
		case rule != want:
			t.Errorf("%s runs under rule %q; want its package's name, %q", name, rule, want)
		}
	}
	if !slices.ContainsFunc(finders, func(f finder) bool { return f.rule == "analysed" }) {
		t.Error("check:analyzers does not run the analysed rule")
	}
}

// listDeclaredFinders returns the full name of each exported function of a tools/lint package, outside its tests,
// whose signature is a finder's: one string parameter, the root, and the results []baselines.Finding and error.
func listDeclaredFinders(t *testing.T) []string {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(lint, "*", "*.go"))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		syntax, err := parser.ParseFile(token.NewFileSet(), file, nil, parser.SkipObjectResolution)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range syntax.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Recv == nil && fn.Name.IsExported() && isFinder(fn.Type) {
				names = append(names, lintPath+"/"+filepath.Base(filepath.Dir(file))+"."+fn.Name.Name)
			}
		}
	}
	return names
}

// isFinder reports whether a function's type is func(string) ([]baselines.Finding, error).
func isFinder(fn *ast.FuncType) bool {
	params, results := fn.Params.List, fn.Results
	if len(params) != 1 || len(params[0].Names) > 1 || !isIdent(params[0].Type, "string") ||
		results == nil || len(results.List) != 2 || !isIdent(results.List[1].Type, "error") {
		return false
	}
	slice, ok := results.List[0].Type.(*ast.ArrayType)
	if !ok || slice.Len != nil {
		return false
	}
	selector, ok := slice.Elt.(*ast.SelectorExpr)
	return ok && isIdent(selector.X, "baselines") && selector.Sel.Name == "Finding"
}

func isIdent(expr ast.Expr, name string) bool {
	ident, ok := expr.(*ast.Ident)
	return ok && ident.Name == name
}
