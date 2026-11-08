package logging

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// What code the core runs logs of an error: its class alone (logging.Attr.ErrClass), never its text, which can name a
// person. forbidigo refuses Attr.Err by its name in core/ and shared/ (.golangci.yml); this closes the ways round the
// name there, but in shared/logging, which defines Err, tests included and generated code aside: any selection of
// Attrs's Err method, through a type that embeds Attrs too, any conversion of a value whose methods include it to an
// interface or a type parameter (converted), whose method set a type assertion could give Err back from, and any type
// argument whose methods include it, which a generic body could reach Err through as well.

// coreRuns reports whether a package at path runs in the core: core/, and shared/, whose code cannot know whether the
// core or the server called it.
func coreRuns(path string) bool {
	return scope.Under(path, scope.Root+"/core", scope.Root+"/shared") && !scope.Under(path, loggingPath)
}

// checkErrText reports, in pass's files but generated ones, each selection of logging.Attrs.Err, each conversion of a
// value whose methods include it, and each instance of a generic function or type with a type argument whose methods
// do, which no value shows.
func checkErrText(pass *analysis.Pass) {
	errText := errMethod(pass.Pkg)
	if errText == nil {
		return
	}
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			if sel, ok := node.(*ast.SelectorExpr); ok {
				if s := pass.TypesInfo.Selections[sel]; s != nil && s.Obj() == errText {
					pass.Reportf(sel.Sel.Pos(), "selects logging.Attrs.Err, whose error text code the core runs never "+
						"logs: log the error's class, with logging.Attr.ErrClass")
				}
			}
			if id, ok := node.(*ast.Ident); ok { // a type argument, which no value shows
				for arg := range pass.TypesInfo.Instances[id].TypeArgs.Types() {
					if method(arg, "Err") == errText {
						pass.Reportf(id.Pos(), "instantiates %s with %s, whose methods include logging.Attrs.Err, which "+
							"its code could reach: log an error's class, with logging.Attr.ErrClass", id.Name, short(arg))
					}
				}
			}
			for _, place := range converted(pass.TypesInfo, node, stack) {
				if method(place.From, "Err") == errText {
					pass.Reportf(node.Pos(), "converts %s, whose methods include logging.Attrs.Err, to %s, through which "+
						"code the core runs could log an error's text: log its class, with logging.Attr.ErrClass",
						short(place.From), short(place.To))
				}
			}
			return true
		})
	}
}

// errMethod is logging.Attrs's Err method, when pkg reaches shared/logging, or nil.
func errMethod(pkg *types.Package) *types.Func {
	logging := reached(pkg, loggingPath, map[*types.Package]bool{})
	if logging == nil {
		return nil
	}
	attrs, ok := logging.Scope().Lookup("Attrs").(*types.TypeName)
	if !ok {
		return nil
	}
	return method(attrs.Type(), "Err")
}

// method is the method named name in the method set of a value of type t, promoted through embedded fields, or nil.
func method(t types.Type, name string) *types.Func {
	obj, _, _ := types.LookupFieldOrMethod(t, false, nil, name)
	found, _ := obj.(*types.Func)
	return found
}
