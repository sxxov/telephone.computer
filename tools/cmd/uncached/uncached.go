package main

import (
	"context"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/workspace"
)

// packagesPath is go/packages, whose Load runs go list.
const packagesPath = "golang.org/x/tools/go/packages"

// ListLoading returns the tests of the packages patterns match, as go list lists them in dir with env added
// (workspace.ListMatchedPackages), that load packages through go/packages: each package's import path mapped to the
// sorted names of its tests that do. A test loads when its body calls packages.Load, under the name its file gives the
// package or through a dot import (names.FindBinding), or names a declaration in its package's test files that loads,
// as a sync.OnceValues of a Load does. Code outside the test files is not followed.
//
// Not picked: the tests that run go list over their own testdata, as analysistest.Run and workspace.ListPackages do.
// They name each folder they hand go list through fixture.PrepareListed, which keys go test's cached result on every
// file there and in each folder of the module that a go.mod or go.work there replaces a module with or uses, so they
// rerun when one changes without running uncached; tools/lint/listed holds them to it. Still unkeyed: a file go
// list reads above the folder, such as a go.mod there, and the module that holds the test, which a go.work may use.
func ListLoading(ctx context.Context, dir string, env []string, patterns ...string) (map[string][]string, error) {
	packages, err := workspace.ListMatchedPackages(ctx, dir, env, patterns...)
	if err != nil {
		return nil, err
	}
	found := map[string][]string{}
	for _, pkg := range packages {
		var files []string
		for _, name := range slices.Concat(pkg.TestGoFiles, pkg.XTestGoFiles) {
			files = append(files, filepath.Join(pkg.Dir, name))
		}
		tests, err := listLoadingTests(files)
		if err != nil {
			return nil, err
		}
		if len(tests) > 0 {
			found[pkg.ImportPath] = tests
		}
	}
	return found, nil
}

// listLoadingTests returns the sorted names of the tests in a package's test files that load packages through
// go/packages.
func listLoadingTests(files []string) ([]string, error) {
	fset := token.NewFileSet()
	loads := map[string]bool{}     // the top-level declarations that load
	uses := map[string][]string{}  // the names each top-level declaration uses
	tests := map[string]struct{}{} // the tests declared
	for _, file := range files {
		f, err := parser.ParseFile(fset, file, nil, parser.SkipObjectResolution)
		if err != nil {
			return nil, err
		}
		local, dot := names.FindBinding(f, packagesPath)
		for _, decl := range f.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Recv == nil && isTest(fn.Name.Name) {
				tests[fn.Name.Name] = struct{}{}
			}
			for name, node := range collectDeclared(decl) {
				selected := map[*ast.Ident]bool{} // a selector's name, which a dot import does not bind
				ast.Inspect(node, func(n ast.Node) bool {
					switch n := n.(type) {
					case *ast.SelectorExpr:
						selected[n.Sel] = true
						if x, ok := n.X.(*ast.Ident); ok && local != "" && x.Name == local && n.Sel.Name == "Load" {
							loads[name] = true
						}
					case *ast.Ident:
						if dot && n.Name == "Load" && !selected[n] {
							loads[name] = true
						}
						uses[name] = append(uses[name], n.Name)
					}
					return true
				})
			}
		}
	}
	for changed := true; changed; { // a declaration that names one that loads loads too
		changed = false
		for name, used := range uses {
			if !loads[name] && slices.ContainsFunc(used, func(u string) bool { return loads[u] }) {
				loads[name], changed = true, true
			}
		}
	}
	var found []string
	for name := range tests {
		if loads[name] {
			found = append(found, name)
		}
	}
	slices.Sort(found)
	return found, nil
}

// collectDeclared maps each name a top-level declaration declares to the node that declares it: a function or method by
// its name, and each variable of a var declaration to its spec. Types and constants load nothing.
func collectDeclared(decl ast.Decl) map[string]ast.Node {
	nodes := map[string]ast.Node{}
	switch decl := decl.(type) {
	case *ast.FuncDecl:
		nodes[decl.Name.Name] = decl
	case *ast.GenDecl:
		if decl.Tok != token.VAR {
			break
		}
		for _, spec := range decl.Specs {
			for _, name := range spec.(*ast.ValueSpec).Names {
				nodes[name.Name] = spec
			}
		}
	}
	return nodes
}

// isTest reports whether a function named name is a test, as go test finds them: Test, or Test followed by a name
// that does not start with a lower-case letter, but TestMain.
func isTest(name string) bool {
	rest, ok := strings.CutPrefix(name, "Test")
	next, _ := utf8.DecodeRuneInString(rest)
	return ok && name != "TestMain" && (rest == "" || !unicode.IsLower(next))
}

// buildGoTestArgs returns the go test command that runs loading's tests uncached, each package by its import path,
// stopping a hung package after timeout.
func buildGoTestArgs(timeout time.Duration, loading map[string][]string) []string {
	var tests []string
	for _, each := range loading {
		tests = append(tests, each...)
	}
	slices.Sort(tests)
	run := "^(" + strings.Join(slices.Compact(tests), "|") + ")$"
	return slices.Concat([]string{"go", "test", "-count=1", "-timeout=" + timeout.String(), "-run", run},
		slices.Sorted(maps.Keys(loading)))
}

// Run is one run of the tool: the folder go list and go test run in ("" for the working one), what they add to the
// environment, the patterns whose loading tests run, and go test's -timeout, which the task passes in.
type Run struct {
	Dir             string
	Env, Patterns   []string
	Timeout         time.Duration
	DryRun, Verbose bool
}

// run runs, through runner, the loading tests of r's patterns uncached, and returns 0 when they pass or none load, 1
// when go test fails, and 2 when no -timeout was given or the tests could not be found.
func (r Run) run(ctx context.Context, runner command.Runner, stdout, stderr io.Writer) int {
	if r.Timeout <= 0 {
		_, _ = fmt.Fprintln(stderr, "uncached: give -timeout, go test's stop for a hung package, as check:test does")
		return 2
	}
	loading, err := ListLoading(ctx, r.Dir, r.Env, r.Patterns...)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "uncached:", err)
		return 2
	}
	if len(loading) == 0 {
		_, _ = fmt.Fprintln(stdout, "uncached: no test of", strings.Join(r.Patterns, " "), "loads packages through "+
			"go/packages")
		return 0
	}
	args := buildGoTestArgs(r.Timeout, loading)
	if r.DryRun || r.Verbose {
		_, _ = fmt.Fprintln(stdout, command.FormatLine(args...))
		if r.DryRun {
			return 0
		}
	}
	spec := command.Spec{Dir: r.Dir, Env: r.Env, Stdout: stdout, Stderr: stderr}
	if err := runner(ctx, spec, args[0], args[1:]...); err != nil {
		_, _ = fmt.Fprintln(stderr, "uncached:", err)
		return 1
	}
	return 0
}
