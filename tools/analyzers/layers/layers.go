// Package layers reports imports that cross the workspace's layers. In a go.work workspace every module can import
// every other, so the layering is a rule: shared imports neither the core nor the server, the core and the server never
// import each other, and nothing ships the tools. The test harness is a layer too: only tests import it.
package layers

import (
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports an import of a v3 module that the importing module's layer does not allow, and an import of the
// test harness into a product file that is no test.
var Analyzer = &analysis.Analyzer{
	Name: "layers",
	Doc:  "reports imports across the workspace's layers: shared, then the core and the server, with tools beside",
	Run:  run,
}

const (
	shared = scope.Root + "/shared"
	core   = scope.Root + "/core"
	server = scope.Root + "/server"
	tools  = scope.Root + "/tools"
)

// allowed lists, for each module, the v3 modules it may import. Tools may import anything.
var allowed = map[string][]string{
	shared: {shared},
	core:   {core, shared},
	server: {server, shared},
}

func run(pass *analysis.Pass) (any, error) {
	from := module(pass.Pkg.Path())
	if from == "" || from == tools {
		return nil, nil
	}
	harness := scope.Under(pass.Pkg.Path(), scope.Harness...)
	for _, file := range pass.Files {
		test := strings.HasSuffix(pass.Fset.Position(file.Package).Filename, "_test.go")
		for _, spec := range file.Imports {
			path, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				continue
			}
			to := module(path)
			if to != "" && !scope.Under(to, allowed[from]...) {
				pass.Reportf(spec.Pos(), "%s may not import %s: %s", from, to, reason(to))
			}
			if !test && !harness && scope.Under(path, scope.Harness...) {
				pass.Reportf(spec.Pos(), "only tests may import %s: the harness decodes fixture files unchecked, so no "+
					"product input may pass through it", path)
			}
		}
	}
	return nil, nil
}

// module returns the v3 module a package belongs to, or "" for packages outside the workspace.
func module(path string) string {
	for _, m := range []string{shared, core, server, tools} {
		if scope.Under(path, m) {
			return m
		}
	}
	return ""
}

func reason(to string) string {
	switch to {
	case core:
		return "the core runs on the phone, and only the apps link it"
	case server:
		return "the core reaches the server through the generated client, never its code"
	default:
		return "tools are for development and never ship"
	}
}
