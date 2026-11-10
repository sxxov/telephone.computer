package logging

import (
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// What code the core runs logs of an error: its class alone (logging.Attr.ErrClass), never its text (Attr.Err),
// which can name a person, as whatsmeow's JIDs do. In core/ and shared/, but shared/logging, which defines Err, tests
// included and generated code aside, this is the whole refusal of Err, by the method itself rather than its name: each
// place code can call it (reach.Uses), however the package or the type is named, through a type that embeds Attrs
// too; a value whose methods include it converted to an interface or a type parameter, whose method set a type
// assertion could give Err back from; and a type argument whose methods include it, which a generic body could reach
// Err through as well.

// coreRuns reports whether a package at path runs in the core: core/, and shared/, whose code cannot know whether the
// core or the server called it.
func coreRuns(path string) bool {
	return scope.Under(path, scope.Root+"/core", scope.Root+"/shared") && !scope.Under(path, loggingPath)
}

// checkErrText reports, in pass's files but generated ones, each place code can call logging.Attrs.Err (reach.Uses).
// It fails when the package reaches shared/logging but finds no Attrs.Err there (reach.Method), which would leave it
// refusing nothing.
func checkErrText(pass *analysis.Pass) error {
	errText, err := reach.Method(pass.Pkg, loggingPath, "Attrs", "Err")
	if errText == nil {
		return err
	}
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		for use := range reach.Uses(pass.TypesInfo, file, errText) {
			switch use.Kind {
			case reach.Selected:
				pass.Reportf(use.At.Pos(), "selects logging.Attrs.Err, whose error text code the core runs never logs: "+
					"log the error's class, with logging.Attr.ErrClass")
			case reach.Instantiated:
				pass.Reportf(use.At.Pos(), "instantiates %s with %s, whose methods include logging.Attrs.Err, which its "+
					"code could reach: log an error's class, with logging.Attr.ErrClass", use.At, short(use.Type))
			case reach.Converted:
				pass.Reportf(use.At.Pos(), "converts %s, whose methods include logging.Attrs.Err, to %s, through which "+
					"code the core runs could log an error's text: log its class, with logging.Attr.ErrClass",
					short(use.Type), short(use.To))
			}
		}
	}
	return nil
}

// method is the method named name in the method set of a value of type t, promoted through embedded fields, or nil.
func method(t types.Type, name string) *types.Func {
	obj, _, _ := types.LookupFieldOrMethod(t, false, nil, name)
	found, _ := obj.(*types.Func)
	return found
}
