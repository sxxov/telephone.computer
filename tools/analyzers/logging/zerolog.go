package logging

import (
	"go/ast"
	"go/types"
	"path/filepath"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/slots"
)

// bridgev2's logger is built in core/bridge/log.go alone (bridge.Zerolog), which logs each event's level through the
// core's logger and drops its message and fields, where event ids and JIDs sit (C21). In product code, tests and
// generated code aside, this rule refuses, by their objects however a package is named, what would build another or
// hand an event's text on: zerolog.New and Logger.Output, which give a logger a writer, but Zerolog's own call of New;
// Logger.Hook, which hands each hook every event's level and message text, whatever the writer; and anything of
// zerolog/log, whose global logger writes to stderr, or of go.mau.fi/zeroconfig, which compiles a logger that writes
// files and journald. As with Attrs.Err (core.go), a value whose methods include Output or Hook is converted to no
// interface or type parameter, nor is it a type argument, through which code could call them by another name. A test
// may build a logger, to capture what bridgev2 logs, and a tool, outside product code, is no part of the apps.

const zerologPath = "github.com/rs/zerolog"

// zerologRefused are zerolog's functions and methods that open bridgev2's logger to an event's text, by their full
// names (tools/internal/names), each with what it does.
var zerologRefused = map[string]string{
	zerologPath + ".New":                  "gives a logger a writer",
	"(" + zerologPath + ".Logger).Output": "gives a logger a writer",
	"(" + zerologPath + ".Logger).Hook":   "hands each hook every event's level and message text",
}

// zerologMethods are the names of zerologRefused's methods, which a value's methods could include.
var zerologMethods = []string{"Output", "Hook"}

// zerologPackages are the packages no object of which product code uses, each with what it does.
var zerologPackages = map[string]string{
	zerologPath + "/log":   "is zerolog/log's global logger, which writes to stderr",
	"go.mau.fi/zeroconfig": "compiles a logger that writes files and journald",
}

// zerologOwn is the one file that builds bridgev2's logger, and the one function it may call to.
const zerologOwn, zerologOwnFile, zerologOwnCall = scope.Root + "/core/bridge", "log.go", zerologPath + ".New"

const oneLogger = "bridgev2's logger is bridge.Zerolog's, which drops each event's text and fields; build no other"

// checkZerolog reports, in pass's files but tests and generated ones, each use of what zerologRefused and
// zerologPackages name, but Zerolog's call of New in its own file, and each conversion to an interface or a type
// parameter, and each type argument, of a type whose methods include one of zerologRefused's.
func checkZerolog(pass *analysis.Pass) {
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) || scope.GeneratedFile(pass, file) {
			continue
		}
		own := pass.Pkg.Path() == zerologOwn && filepath.Base(pass.Fset.File(file.Pos()).Name()) == zerologOwnFile
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			if id, ok := node.(*ast.Ident); ok {
				if what, name := refusedZerolog(pass.TypesInfo.Uses[id]); what != "" && (!own || name != zerologOwnCall) {
					pass.Reportf(id.Pos(), "%s %s: %s", name, what, oneLogger)
				}
				for arg := range pass.TypesInfo.Instances[id].TypeArgs.Types() { // a type argument, which no value shows
					if fn := zerologMethod(arg); fn != nil {
						pass.Reportf(id.Pos(), "instantiates %s with %s, whose methods include %s, which its code could "+
							"call: %s", id.Name, short(arg), fn.FullName(), oneLogger)
					}
				}
			}
			for _, place := range slots.Converted(pass.TypesInfo, node, stack) {
				if fn := zerologMethod(place.From); fn != nil {
					pass.Reportf(node.Pos(), "converts %s, whose methods include %s, to %s, through which code could "+
						"call it by another name: %s", short(place.From), fn.FullName(), short(place.To), oneLogger)
				}
			}
			return true
		})
	}
}

// refusedZerolog is what obj does and its full name, when product code may not use it, or "".
func refusedZerolog(obj types.Object) (what, name string) {
	if obj == nil || obj.Pkg() == nil {
		return "", ""
	}
	if fn, ok := obj.(*types.Func); ok {
		obj = fn.Origin()
	}
	name = names.Full(obj)
	if what, ok := zerologPackages[obj.Pkg().Path()]; ok {
		if name == "" { // such as a field of a struct no type of the package's names
			name = obj.Pkg().Path() + "." + obj.Name()
		}
		return what, name
	}
	return zerologRefused[name], name
}

// zerologMethod is the first of zerologRefused's methods in the method set of a value of type t, or nil.
func zerologMethod(t types.Type) *types.Func {
	for _, name := range zerologMethods {
		if fn := method(t, name); fn != nil && zerologRefused[names.Full(fn.Origin())] != "" {
			return fn
		}
	}
	return nil
}
