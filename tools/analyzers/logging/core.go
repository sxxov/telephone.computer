package logging

import (
	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// What code the core runs logs of an error: its class alone (logging.Attr.ErrClass), never its text (Attr.Err),
// which can name a person, as whatsmeow's JIDs do. In core/ and shared/, but shared/logging, which defines Err, tests
// included and generated code aside, this is the whole refusal of Err, by the method itself rather than its name: each
// place code can call it (reach.ListUses), however the package or the type is named, through a type that embeds Attrs
// too; a value whose methods include it converted to an interface or a type parameter, whose method set a type
// assertion could give Err back from; and a type argument whose methods include it, which a generic body could reach
// Err through as well.

// isCoreRun reports whether a package at path runs in the core (scope.CoreRuns), but shared/logging, which defines Err.
func isCoreRun(path string) bool {
	return scope.IsUnder(path, scope.CoreRuns...) && !scope.IsUnder(path, scope.Logging)
}

// checkCoreErrText reports, in pass's files but generated ones, each place code can call logging.Attrs.Err
// (reach.ListUses). It fails when the package reaches shared/logging but finds no Attrs.Err there (reach.FindMethod),
// which would leave it refusing nothing.
func checkCoreErrText(pass *analysis.Pass) error {
	errText, err := reach.FindMethod(pass.Pkg, scope.Logging, "Attrs", "Err")
	if errText == nil {
		return err
	}
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) {
			continue
		}
		for use := range reach.ListUses(pass.TypesInfo, file, errText) {
			switch use.Kind {
			case reach.Selected:
				pass.Reportf(use.At.Pos(), "selects logging.Attrs.Err, whose error text code the core runs never logs: "+
					"log the error's class, with logging.Attr.ErrClass")
			case reach.Instantiated:
				pass.Reportf(use.At.Pos(), "instantiates %s with %s, whose methods or its pointer's include logging.Attrs.Err, "+
					"which its code could reach: log an error's class, with logging.Attr.ErrClass", use.At, formatShort(use.Type))
			case reach.Converted:
				pass.Reportf(use.At.Pos(), "converts %s, whose methods include logging.Attrs.Err, to %s, through which "+
					"code the core runs could log an error's text: log its class, with logging.Attr.ErrClass",
					formatShort(use.Type), formatShort(use.To))
			}
		}
	}
	return nil
}
