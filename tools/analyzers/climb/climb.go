// Package climb reports a tools test's constant path whose ".." climbs out of the tools module. go test reruns a
// cached test when a file it read changes only if the file lies inside the test's module, so a test that reads a file
// above the module by such a path passes from the cache after that file changes. It reads the file by the path
// fixture.Outside returns, and starts a walk of the repository, or a command run in it, at fixture.FindRepositoryRoot.
// tools/internal/fixture, which implements both, is the one package that climbs.
package climb

import (
	"go/ast"
	"go/constant"
	"go/types"
	"path"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in a _test.go file of the tools module outside tools/internal/fixture, a string constant, or a
// filepath.Join or path.Join of constants, that climbs out of the module from the package's folder, where a test runs.
// A named constant is judged where it is declared, and a constant in a composite literal is a test's data, a case or
// a wanted result, unless it sets a field of a type from outside the module, such as exec.Cmd's Dir.
var Analyzer = &analysis.Analyzer{
	Name: "climb",
	Doc: "reports a tools test's constant path that climbs out of the module: read a file outside it by fixture.Outside, " +
		"and start a walk at fixture.FindRepositoryRoot",
	Run: run,
}

// fixture is the package that reads files outside the module for the tools tests, by the climbs this rule refuses.
const fixture = scope.Tools + "/internal/fixture"

// joins are the functions that join constant elements into one path, judged whole: ".." after "testdata" stays inside.
var joins = map[string]bool{"path/filepath.Join": true, "path.Join": true}

func run(pass *analysis.Pass) (any, error) {
	if pass.Module == nil || pass.Module.Path != scope.Tools || scope.Under(pass.Pkg.Path(), fixture) {
		return nil, nil
	}
	// The test runs in its package's folder, which lies this far into the module.
	c := checker{pass: pass, folder: strings.TrimPrefix(strings.TrimPrefix(
		strings.TrimSuffix(pass.Pkg.Path(), "_test"), scope.Tools), "/")}
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) {
			ast.Inspect(file, c.visit)
		}
	}
	return nil, nil
}

// checker judges the constant paths of one package's tests, which run in folder, the package's within the module.
type checker struct {
	pass   *analysis.Pass
	folder string
}

func (c checker) visit(node ast.Node) bool {
	switch node := node.(type) {
	case *ast.CallExpr:
		if !joins[names.Full(typeutil.Callee(c.pass.TypesInfo, node))] || node.Ellipsis.IsValid() {
			return true
		}
		c.join(node)
		return false
	case *ast.CompositeLit:
		if c.setsAField(node) {
			return true
		}
		for _, element := range node.Elts {
			parts := []ast.Expr{element}
			if pair, ok := element.(*ast.KeyValueExpr); ok {
				parts = []ast.Expr{pair.Key, pair.Value}
			}
			c.skipConstants(parts)
		}
		return false
	case ast.Expr:
		value, ok := c.readConstantString(node)
		if !ok {
			return true
		}
		if !isNamed(node) {
			c.judge(node, value)
		}
		return false
	}
	return true
}

// join judges a call of one of joins by its leading constants, one path from the test's folder. A constant after a
// variable is relative to what the variable holds, so it is not judged.
func (c checker) join(call *ast.CallExpr) {
	var elements []string
	for _, arg := range call.Args {
		value, ok := c.readConstantString(arg)
		if !ok {
			break
		}
		elements = append(elements, value)
	}
	if len(elements) > 0 {
		c.judge(call, path.Join(elements...))
	}
	c.skipConstants(call.Args[len(elements):])
}

// skipConstants visits each of exprs but a constant.
func (c checker) skipConstants(exprs []ast.Expr) {
	for _, expr := range exprs {
		if _, ok := c.readConstantString(expr); !ok {
			ast.Inspect(expr, c.visit)
		}
	}
}

// judge reports node if the path value climbs out of the module from the test's folder. A URL and an absolute path
// do not climb.
func (c checker) judge(node ast.Node, value string) {
	if strings.Contains(value, "://") || path.IsAbs(value) {
		return
	}
	if joined := path.Join(c.folder, value); joined == ".." || strings.HasPrefix(joined, "../") {
		c.pass.Reportf(node.Pos(), "this path climbs out of the tools module, so go test keeps the test's cached result "+
			"when what it reaches changes: read a file by fixture.Outside, and start a walk at fixture.FindRepositoryRoot")
	}
}

func (c checker) readConstantString(expr ast.Expr) (string, bool) {
	if tv, ok := c.pass.TypesInfo.Types[expr]; ok && tv.Value != nil && tv.Value.Kind() == constant.String {
		return constant.StringVal(tv.Value), true
	}
	return "", false
}

// setsAField reports whether lit is a struct of a type from outside the module, such as exec.Cmd or packages.Config:
// its fields are an API's, whose paths it reaches, where a slice, a map or a struct of the module's own holds a test's
// cases and the results it wants.
func (c checker) setsAField(lit *ast.CompositeLit) bool {
	named := names.Named(c.pass.TypesInfo.TypeOf(lit))
	if named == nil || named.Obj().Pkg() == nil {
		return false
	}
	_, isStruct := named.Underlying().(*types.Struct)
	return isStruct && !scope.Within(named.Obj().Pkg().Path(), c.pass.Module.Path)
}

// isNamed reports whether the constant expression expr names a constant, up or pkg.Up, which is judged where it is
// declared.
func isNamed(expr ast.Expr) bool {
	switch ast.Unparen(expr).(type) {
	case *ast.Ident, *ast.SelectorExpr:
		return true
	}
	return false
}
