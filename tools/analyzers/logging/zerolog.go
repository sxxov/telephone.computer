package logging

import (
	"errors"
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
// event's level and message text, whatever the writer; anything of zerolog/log, whose global logger writes to stderr;
// and zeroconfig's Config.Compile, which compiles a logger that writes files and journald, with anything else of
// go.mau.fi/zeroconfig. It knows them by their objects in the packages the code reaches, however a package is named,
// and fails when it reaches zerolog or zeroconfig and finds one of them not there, which would leave it refusing
// nothing. As with Attrs.Err (core.go), each place code can call Output, Hook or Compile counts (reach.Uses): a
// selection; a type argument whose methods or its pointer's include one; and such a value converted to an interface
// or a type parameter, through which code could call it by another name, as a *zeroconfig.Config reached through
// bridgeconfig's Logging field, which names no zeroconfig. A test may build a logger, to capture what bridgev2 logs,
// and a tool, outside product code, is no part of the apps.

const zerologPath, zeroconfigPath = "github.com/rs/zerolog", "go.mau.fi/zeroconfig"

// zerologNew is what zerolog.New does, which only Zerolog may call.
const zerologNew = "gives a logger a writer"

// zerologMethods are the methods that open bridgev2's logger to an event's text, each with its package, its type and
// what it does.
var zerologMethods = []struct{ path, typ, name, what string }{
	{zerologPath, "Logger", "Output", "gives a logger a writer"},
	{zerologPath, "Logger", "Hook", "hands each hook every event's level and message text"},
	{zeroconfigPath, "Config", "Compile", zerologPackages[zeroconfigPath]},
}

// zerologPackages are the packages no object of which product code uses, each with what it does.
var zerologPackages = map[string]string{
	zerologPath + "/log": "is zerolog/log's global logger, which writes to stderr",
	zeroconfigPath:       "compiles a logger that writes files and journald",
}

// zerologOwn is the one function, in its package and file, that builds bridgev2's logger, which may call New.
const zerologOwn, zerologOwnFile, zerologOwnFunc = scope.Root + "/core/bridge", "log.go", "Zerolog"

const oneLogger = "bridgev2's logger is bridge.Zerolog's, which drops each event's text and fields; build no other"

// zerologRefused is what of zerolog and zeroconfig the rule refuses in pkg.
type zerologRefused struct {
	newFn    *types.Func               // zerolog.New, or nil when pkg reaches no zerolog
	methods  []*types.Func             // zerologMethods' that pkg reaches, in their order
	what     map[*types.Func]string    // what each of methods does
	packages map[*types.Package]string // zerologPackages' that pkg reaches, with what each does
}

// refusedZerolog resolves zerologRefused in pkg. It fails, with each that is missing, when pkg reaches zerolog and finds
// no New, or reaches a package of zerologMethods' and finds one of them not there (reach.Method).
func refusedZerolog(pkg *types.Package) (zerologRefused, error) {
	refused := zerologRefused{what: map[*types.Func]string{}, packages: map[*types.Package]string{}}
	var errs []error
	if zerolog := reach.Imported(pkg, zerologPath); zerolog != nil {
		var ok bool
		if refused.newFn, ok = zerolog.Scope().Lookup("New").(*types.Func); !ok {
			errs = append(errs, fmt.Errorf("%s declares no New: %w", zerologPath, reach.ErrNoMethod))
		}
	}
	for _, m := range zerologMethods {
		fn, err := reach.Method(pkg, m.path, m.typ, m.name)
		errs = append(errs, err)
		if fn != nil {
			refused.methods = append(refused.methods, fn)
			refused.what[fn] = m.what
		}
	}
	for path, does := range zerologPackages {
		if found := reach.Imported(pkg, path); found != nil {
			refused.packages[found] = does
		}
	}
	return refused, errors.Join(errs...)
}

// checkZerolog reports, in pass's code files (scope.CodeFile), each use of zerolog.New but Zerolog's own, of an object
// of zerologPackages, and each place code can call one of zerologMethods (reach.Uses). It fails as refusedZerolog does.
func checkZerolog(pass *analysis.Pass) error {
	refused, err := refusedZerolog(pass.Pkg)
	if err != nil {
		return err
	}
	for _, file := range pass.Files {
		if !scope.CodeFile(pass, file) {
			continue
		}
		ownFile := pass.Pkg.Path() == zerologOwn && filepath.Base(pass.Fset.File(file.Pos()).Name()) == zerologOwnFile
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			if id, ok := node.(*ast.Ident); ok {
				refused.checkObject(pass, id, ownFile && inZerolog(stack))
			}
			return true
		})
		for use := range reach.Uses(pass.TypesInfo, file, refused.methods...) {
			switch use.Kind {
			case reach.Selected:
				pass.Reportf(use.At.Pos(), "%s %s: %s", use.Method.FullName(), refused.what[use.Method], oneLogger)
			case reach.Instantiated:
				pass.Reportf(use.At.Pos(), "instantiates %s with %s, whose methods or its pointer's include %s, which its "+
					"code could call: %s", use.At, short(use.Type), use.Method.FullName(), oneLogger)
			case reach.Converted:
				pass.Reportf(use.At.Pos(), "converts %s, whose methods include %s, to %s, through which code could "+
					"call it by another name: %s", short(use.Type), use.Method.FullName(), short(use.To), oneLogger)
			}
		}
	}
	return nil
}

// inZerolog reports whether stack, the nodes enclosing one, is inside the function Zerolog.
func inZerolog(stack []ast.Node) bool {
	for _, node := range stack {
		if decl, ok := node.(*ast.FuncDecl); ok {
			return decl.Recv == nil && decl.Name.Name == zerologOwnFunc
		}
	}
	return false
}

// checkObject reports id when it uses New, but where own, or an object of one of packages other than a method
// reach.Uses reports.
func (refused zerologRefused) checkObject(pass *analysis.Pass, id *ast.Ident, own bool) {
	obj := pass.TypesInfo.Uses[id]
	if obj == nil || obj.Pkg() == nil {
		return
	}
	if obj == refused.newFn && !own {
		pass.Reportf(id.Pos(), "%s %s: %s", refused.newFn.FullName(), zerologNew, oneLogger)
	}
	if fn, ok := obj.(*types.Func); ok {
		obj = fn.Origin()
		if refused.what[fn.Origin()] != "" { // reach.Uses reports it
			return
		}
	}
	if does, ok := refused.packages[obj.Pkg()]; ok {
		name := names.Full(obj)
		if name == "" { // such as a field of a struct no type of the package's names
			name = obj.Pkg().Path() + "." + obj.Name()
		}
		pass.Reportf(id.Pos(), "%s %s: %s", name, does, oneLogger)
	}
}
