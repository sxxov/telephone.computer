package logging

import (
	"fmt"
	"go/ast"
	"go/types"
	"path/filepath"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// bridgev2's logger is built in core/bridge/log.go alone (bridge.Zerolog), which logs each event's level through the
// core's logger and drops its message and fields, where event ids and JIDs sit (C21). In product code, tests and
// generated code aside, this rule refuses what would build another or hand an event's text on: zerolog.New and
// Logger.Output, which give a logger a writer, but Zerolog's own call of New; Logger.Hook, which hands each hook every
// event's level and message text, whatever the writer; and anything of zerolog/log, whose global logger writes to
// stderr, or of go.mau.fi/zeroconfig, which compiles a logger that writes files and journald. It knows them by their
// objects in the packages the code reaches, however a package is named, and fails when it reaches zerolog and finds
// one of New, Output or Hook not there, which would leave it refusing nothing. As with Attrs.Err (core.go), each place
// code can call Output or Hook counts (reach.Uses): a selection, a type argument whose methods include one, and such a
// value converted to an interface or a type parameter, through which code could call it by another name. A test may
// build a logger, to capture what bridgev2 logs, and a tool, outside product code, is no part of the apps.

const zerologPath = "github.com/rs/zerolog"

// zerologNew is what zerolog.New does, which only Zerolog may call.
const zerologNew = "gives a logger a writer"

// zerologMethods are zerolog.Logger's methods that open bridgev2's logger to an event's text, each with what it does.
var zerologMethods = []struct{ name, what string }{
	{"Output", "gives a logger a writer"},
	{"Hook", "hands each hook every event's level and message text"},
}

// zerologPackages are the packages no object of which product code uses, each with what it does.
var zerologPackages = map[string]string{
	zerologPath + "/log":   "is zerolog/log's global logger, which writes to stderr",
	"go.mau.fi/zeroconfig": "compiles a logger that writes files and journald",
}

// zerologOwn is the one file that builds bridgev2's logger, which may call New.
const zerologOwn, zerologOwnFile = scope.Root + "/core/bridge", "log.go"

const oneLogger = "bridgev2's logger is bridge.Zerolog's, which drops each event's text and fields; build no other"

// checkZerolog reports, in pass's code files (scope.CodeFile), each use of zerolog.New but Zerolog's in its own file,
// of an object of zerologPackages, and each place code can call one of zerologMethods (reach.Uses). It fails when the
// package reaches zerolog but finds New or one of zerologMethods not there.
func checkZerolog(pass *analysis.Pass) error {
	var newFn *types.Func
	var methods []*types.Func
	what := map[*types.Func]string{}
	if zerolog := reach.Imported(pass.Pkg, zerologPath); zerolog != nil {
		var ok bool
		if newFn, ok = zerolog.Scope().Lookup("New").(*types.Func); !ok {
			return fmt.Errorf("%s declares no New: %w", zerologPath, reach.ErrNoMethod)
		}
		for _, m := range zerologMethods {
			fn, err := reach.Method(pass.Pkg, zerologPath, "Logger", m.name)
			if err != nil {
				return err
			}
			methods = append(methods, fn)
			what[fn] = m.what
		}
	}
	packages := map[*types.Package]string{}
	for path, does := range zerologPackages {
		if pkg := reach.Imported(pass.Pkg, path); pkg != nil {
			packages[pkg] = does
		}
	}
	for _, file := range pass.Files {
		if !scope.CodeFile(pass, file) {
			continue
		}
		own := pass.Pkg.Path() == zerologOwn && filepath.Base(pass.Fset.File(file.Pos()).Name()) == zerologOwnFile
		ast.Inspect(file, func(node ast.Node) bool {
			if id, ok := node.(*ast.Ident); ok {
				checkZerologObject(pass, id, newFn, own, packages)
			}
			return true
		})
		for use := range reach.Uses(pass.TypesInfo, file, methods...) {
			switch use.Kind {
			case reach.Selected:
				pass.Reportf(use.At.Pos(), "%s %s: %s", use.Method.FullName(), what[use.Method], oneLogger)
			case reach.Instantiated:
				pass.Reportf(use.At.Pos(), "instantiates %s with %s, whose methods include %s, which its code could "+
					"call: %s", use.At, short(use.Type), use.Method.FullName(), oneLogger)
			case reach.Converted:
				pass.Reportf(use.At.Pos(), "converts %s, whose methods include %s, to %s, through which code could "+
					"call it by another name: %s", short(use.Type), use.Method.FullName(), short(use.To), oneLogger)
			}
		}
	}
	return nil
}

// checkZerologObject reports id when it uses newFn outside Zerolog's own file, or an object of one of packages.
func checkZerologObject(
	pass *analysis.Pass, id *ast.Ident, newFn *types.Func, own bool, packages map[*types.Package]string,
) {
	obj := pass.TypesInfo.Uses[id]
	if obj == nil || obj.Pkg() == nil {
		return
	}
	if obj == newFn && !own {
		pass.Reportf(id.Pos(), "%s %s: %s", newFn.FullName(), zerologNew, oneLogger)
	}
	if does, ok := packages[obj.Pkg()]; ok {
		if fn, ok := obj.(*types.Func); ok {
			obj = fn.Origin()
		}
		name := names.Full(obj)
		if name == "" { // such as a field of a struct no type of the package's names
			name = obj.Pkg().Path() + "." + obj.Name()
		}
		pass.Reportf(id.Pos(), "%s %s: %s", name, does, oneLogger)
	}
}
