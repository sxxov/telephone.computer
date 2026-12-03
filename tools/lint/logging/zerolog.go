package logging

import (
	"errors"
	"fmt"
	"go/ast"
	"go/types"
	"path/filepath"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// bridgev2's logger is built in core/bridge/log.go alone (bridge.WrapLog), which logs each event's level through the
// core's logger and drops its message and fields, where event ids and JIDs sit (C21). In product code, tests and
// generated code aside, this rule refuses what would build another or hand an event's text on: zerolog.New and
// Logger.Output, which give a logger a writer, but Zerolog's own call of New; Logger.Hook, which hands each hook every
// event's level and message text, whatever the writer; and zeroconfig's Config.Compile and WriterConfig.Compile, which
// compile a logger or a writer to files and journald. Importing zerolog/log or zeroconfig is depguard's to refuse
// (.golangci.yml's zerolog list); this rule holds the methods code reaches without naming their package, as bridgev2's
// config reaches zeroconfig's. It knows them by their objects in the packages the code reaches, however a package is
// named, and fails when it reaches zerolog or zeroconfig and finds one of them not there, which would leave it refusing
// nothing. As with Attrs.LogErr (core.go), each place code can call one counts (reach.ListUses): a selection; a type
// argument whose methods or its pointer's include one; and such a value converted to an interface or a type parameter,
// through which code could call it by another name, as a *zeroconfig.Config reached through bridgeconfig's Logging
// field. A test may build a logger, to capture what bridgev2 logs, and a tool, outside product code, is no part of the
// apps.

const zerologPath, zeroconfigPath = "github.com/rs/zerolog", "go.mau.fi/zeroconfig"

// zerologNew is what zerolog.New does, which only Zerolog may call.
const zerologNew = "gives a logger a writer"

// zerologMethods are the methods that open bridgev2's logger to an event's text, each with its package, its type and
// what it does.
var zerologMethods = []struct{ path, typ, name, what string }{
	{zerologPath, "Logger", "Output", "gives a logger a writer"},
	{zerologPath, "Logger", "Hook", "hands each hook every event's level and message text"},
	{zeroconfigPath, "Config", "Compile", "compiles a logger that writes files and journald"},
	{zeroconfigPath, "WriterConfig", "Compile", "compiles a writer to files and journald"},
}

// A zerologOwner is the one function, in its package and file, that builds bridgev2's logger, which may call New.
type zerologOwner struct {
	Package  scope.Package `yaml:"package"`
	File     string        `yaml:"file"`
	Function string        `yaml:"function"`
}

const oneLogger = "bridgev2's logger is bridge.WrapLog's, which drops each event's text and fields; build no other"

// zerologRefused is what of zerolog and zeroconfig the rule refuses in pkg.
type zerologRefused struct {
	newFn   *types.Func            // zerolog.New, or nil when pkg reaches no zerolog
	methods []*types.Func          // zerologMethods' that pkg reaches, in their order
	what    map[*types.Func]string // what each of methods does
}

// findRefusedZerolog resolves zerologRefused in pkg. It fails, with each that is missing, when pkg reaches zerolog and
// finds no New, or reaches a package of zerologMethods' and finds one of them not there (reach.FindMethod).
func findRefusedZerolog(pkg *types.Package) (zerologRefused, error) {
	refused := zerologRefused{what: map[*types.Func]string{}}
	var errs []error
	if zerolog := reach.FindImported(pkg, zerologPath); zerolog != nil {
		var ok bool
		if refused.newFn, ok = zerolog.Scope().Lookup("New").(*types.Func); !ok {
			errs = append(errs, fmt.Errorf("%s declares no New: %w", zerologPath, reach.ErrNoMethod))
		}
	}
	for _, m := range zerologMethods {
		fn, err := reach.FindMethod(pkg, m.path, m.typ, m.name)
		errs = append(errs, err)
		if fn != nil {
			refused.methods = append(refused.methods, fn)
			refused.what[fn] = m.what
		}
	}
	return refused, errors.Join(errs...)
}

// checkZerolog reports, in pass's code files (scope.IsCodeFile), each use of zerolog.New but Zerolog's own, and each
// place code can call one of zerologMethods (reach.ListUses). It fails as findRefusedZerolog does.
func checkZerolog(pass *analysis.Pass) error {
	refused, err := findRefusedZerolog(pass.Pkg)
	if err != nil {
		return err
	}
	for _, file := range pass.Files {
		if !scope.IsCodeFile(pass, file) {
			continue
		}
		ownFile := pass.Pkg.Path() == string(settings.Zerolog.Package) &&
			filepath.Base(pass.Fset.File(file.Pos()).Name()) == settings.Zerolog.File
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			id, ok := node.(*ast.Ident)
			if !ok || refused.newFn == nil || pass.TypesInfo.Uses[id] != refused.newFn {
				return true
			}
			if own := ownFile && isInZerologOwner(stack); !own {
				pass.Reportf(id.Pos(), "%s %s: %s", refused.newFn.FullName(), zerologNew, oneLogger)
			}
			return true
		})
		for use := range reach.ListUses(pass.TypesInfo, file, refused.methods...) {
			switch use.Kind {
			case reach.Selected:
				pass.Reportf(use.At.Pos(), "%s %s: %s", use.Method.FullName(), refused.what[use.Method], oneLogger)
			case reach.Instantiated:
				pass.Reportf(use.At.Pos(), "instantiates %s with %s, whose methods or its pointer's include %s, which its "+
					"code could call: %s", use.At, formatShort(use.Type), use.Method.FullName(), oneLogger)
			case reach.Converted:
				pass.Reportf(use.At.Pos(), "converts %s, whose methods include %s, to %s, through which code could "+
					"call it by another name: %s", formatShort(use.Type), use.Method.FullName(), formatShort(use.To), oneLogger)
			}
		}
	}
	return nil
}

// isInZerologOwner reports whether stack, the nodes enclosing one, is inside the one function that builds
// bridgev2's logger.
func isInZerologOwner(stack []ast.Node) bool {
	for _, node := range stack {
		if decl, ok := node.(*ast.FuncDecl); ok {
			return decl.Recv == nil && decl.Name.Name == settings.Zerolog.Function
		}
	}
	return false
}
