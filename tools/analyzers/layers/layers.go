// Package layers reports imports that cross the workspace's layers. In a go.work workspace every module can import
// every other, so the layering is a rule: shared imports neither the core nor the server, the core and the server never
// import each other, and nothing ships the tools or the evals, which run the server's model calls on their datasets.
// The test harness is a layer too: only tests import it. So is the recorder: outside core/replay, only tests and files
// that only the recorder build compiles import it, so no release build records. A package of ours in no module the layers name, as a new
// go.work module would hold, is in no layer and no product rule's scope, so the product modules may not import it: a
// new module comes by proposal, which places it. A file the build being checked leaves out (another tag, another
// GOOS) has its imports read as syntax, so one run holds every build to these rules.
//
// Serving a Connect service is layered too. Product code mounts a service through its generated server package (a
// package named …server under gen/), whose codecs fail a request that does not decode without quoting it, and whose
// handlers take content as sensitive types. Only those generated files may call a generated connect package's
// New…Handler or connect.WithCodec, and only the generated connect packages may call connect's own New…Handler
// functions: anything else would serve requests, or decode them under another content type, past those codecs. A
// generated server package's New…Handler is for server/api's Mount alone, as the function it is passed: Mux.Handle
// takes any handler, so one mounted any other way would serve its service past the session gate, whose handlers would
// then see the session token, and past the options every service shares.
package layers

import (
	"go/ast"
	"go/parser"
	"go/types"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports an import of a v3 module that the importing module's layer does not allow, or of a package of ours
// in no module it knows, an import of the test harness into a product file that is no test, and a Connect service
// mounted outside its generated server package.
var Analyzer = &analysis.Analyzer{
	Name: "layers",
	Doc: "reports imports across the workspace's layers: shared, then the core and the server, with tools beside; " +
		"of a module in no layer; the test harness outside tests; core/replay outside tests and the recorder build; " +
		"and Connect handlers or codecs made outside the " +
		"generated server packages",
	Run: run,
}

const (
	shared = scope.Root + "/shared"
	core   = scope.Root + "/core"
	server = scope.Root + "/server"
	tools  = scope.Root + "/tools"
	evals  = scope.Root + "/evals"
)

// allowed lists, for each module, the v3 modules it may import. Tools may import anything.
var allowed = map[string][]string{
	shared: {shared},
	core:   {core, shared},
	server: {server, shared},
	evals:  {evals, server, shared},
}

func run(pass *analysis.Pass) (any, error) {
	from := module(pass.Pkg.Path())
	if from == "" || from == tools {
		return nil, nil
	}
	for _, file := range pass.Files {
		checkImports(pass, file, from, scope.TestFile(pass, file))
		checkServing(pass, file)
	}
	ignored, err := scope.ParseIgnored(pass, parser.ImportsOnly|parser.ParseComments)
	if err != nil {
		return nil, err
	}
	for _, file := range ignored {
		checkImports(pass, file, from, scope.TestFile(pass, file))
	}
	return nil, nil
}

// checkImports reports each import in file that the layers forbid a file of module from, test saying whether file is
// a test. It reads the import paths and the //go:build line alone, so it holds a file the build leaves out too.
func checkImports(pass *analysis.Pass, file *ast.File, from string, test bool) {
	harness := scope.Under(pass.Pkg.Path(), scope.Harness...)
	for _, spec := range file.Imports {
		path, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			continue
		}
		to := module(path)
		if to == "" && scope.Under(path, scope.Root) {
			pass.Reportf(spec.Pos(), "%s is in no module the layers know: a new module comes by proposal", path)
		}
		if to != "" && !scope.Under(to, allowed[from]...) {
			pass.Reportf(spec.Pos(), "%s may not import %s: %s", from, to, reason(to))
		}
		if !test && !harness && scope.Under(path, scope.Harness...) {
			pass.Reportf(spec.Pos(), "only tests may import %s: the harness decodes fixture files unchecked, so no "+
				"product input may pass through it", path)
		}
		if !test && scope.Under(path, scope.Replay) && !scope.Under(pass.Pkg.Path(), scope.Replay) &&
			!scope.RequiresTag(file, scope.RecorderTag) {
			pass.Reportf(spec.Pos(), "%s records: outside it, only a file that needs the %s build tag may import "+
				"it, so no release build holds a recorder", path, scope.RecorderTag)
		}
	}
}

// checkServing reports each use in file of a function that serves Connect calls or decodes them, unless file is
// generated code of the kind of package that function is for, and each use of a generated server package's
// New…Handler other than as an argument of api.Mount.
func checkServing(pass *analysis.Pass, file *ast.File) {
	generated := scope.GeneratedFile(pass, file)
	mounted := mountArguments(pass, file)
	ast.Inspect(file, func(node ast.Node) bool {
		ident, ok := node.(*ast.Ident)
		if !ok {
			return true
		}
		fn, ok := pass.TypesInfo.Uses[ident].(*types.Func)
		if !ok {
			return true
		}
		if mountable(fn) {
			if !mounted[ident] {
				pass.Reportf(ident.Pos(), "%s.%s is for api.Mount alone: served any other way, a service is past the "+
					"session gate and the options every service shares", fn.Pkg().Name(), fn.Name())
			}
			return true
		}
		kind := serving(fn)
		if kind == "" || generated && strings.HasSuffix(pass.Pkg.Name(), kind) {
			return true
		}
		pass.Reportf(ident.Pos(), "%s.%s is for the generated …%s packages alone: mount a Connect service "+
			"through its generated …server package, whose codecs fail a request without quoting it and whose "+
			"handlers take content as sensitive types", fn.Pkg().Name(), fn.Name(), kind)
		return true
	})
}

// mount is server/api's Mount, which serves a service with the options every service shares, the session gate first.
const mount = server + "/api.Mount"

// mountArguments returns the names that file passes straight to api.Mount, as the function it is called with.
func mountArguments(pass *analysis.Pass, file *ast.File) map[*ast.Ident]bool {
	mounted := map[*ast.Ident]bool{}
	ast.Inspect(file, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok {
			return true
		}
		if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); !ok || fn.Origin().FullName() != mount {
			return true
		}
		for _, arg := range call.Args {
			switch arg := ast.Unparen(arg).(type) {
			case *ast.Ident:
				mounted[arg] = true
			case *ast.SelectorExpr:
				mounted[arg.Sel] = true
			}
		}
		return true
	})
	return mounted
}

// mountable reports whether fn is a generated server package's New…Handler, which api.Mount alone may take.
func mountable(fn *types.Func) bool { return generatedHandler(fn, scope.ServerSuffix) }

// handler reports whether fn is a function, not a method, whose name starts with New and holds Handler.
func handler(fn *types.Func) bool {
	name := fn.Name()
	return fn.Pkg() != nil && fn.Signature().Recv() == nil && strings.HasPrefix(name, "New") &&
		strings.Contains(name, "Handler")
}

// generatedHandler reports whether fn is a New…Handler of a generated package whose name ends in suffix.
func generatedHandler(fn *types.Func, suffix string) bool {
	return handler(fn) && scope.Generated(fn.Pkg().Path()) && strings.HasSuffix(fn.Pkg().Name(), suffix)
}

// serving is the kind of generated package that alone may use fn: "connect" for connect's own New…Handler functions,
// which the generated connect packages build their handlers with; "server" for a generated connect package's
// New…Handler and connect.WithCodec, which the generated server packages mount and decode with. It is "" for any
// other function.
func serving(fn *types.Func) string {
	if fn.Pkg() == nil || fn.Signature().Recv() != nil {
		return ""
	}
	switch path := fn.Pkg().Path(); {
	case path == scope.Connect && handler(fn):
		return scope.ConnectSuffix
	case path == scope.Connect && fn.Name() == "WithCodec", generatedHandler(fn, scope.ConnectSuffix):
		return scope.ServerSuffix
	}
	return ""
}

// module returns the v3 module a package belongs to, or "" for packages outside the workspace.
func module(path string) string {
	for _, m := range []string{shared, core, server, tools, evals} {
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
	case evals:
		return "the evals make paid model calls for development and never ship"
	default:
		return "tools are for development and never ship"
	}
}
