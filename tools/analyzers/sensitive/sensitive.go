// Package sensitive keeps raw content and the server's secrets in shared/sensitive values. They live in them, and they
// print as [redacted]. Only server/ingest and server/llm may reveal raw content, through sensitive.RevealText and
// sensitive.RevealMedia (scope.ContentPath), and only the packages that check or use a credential may reveal a secret,
// through sensitive.RevealSecret (scope.SecretReaders). Only the push boundaries may reveal an opaque push
// identifier, through sensitive.RevealIdentifier (scope.IdentifierReaders). A reveal anywhere else is reported; any other Reveal
// function no package may call, until this analyzer names its readers. In those packages, a revealed value may only be
// wrapped again, given to its encoder or consumer, or reduced to a fact (flow.go); and on the content path an error
// made outside it may print what it was given, so each must leave it wrapped in sensitive.NewErr (errs.go), and it
// holds no generated code, whose errors that rule does not judge. Reflection's way around the values is nounsafe's to
// report.
package sensitive

import (
	"go/ast"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/scope"
)

// Reveal is the name prefix of every function or method of shared/sensitive that hands out the raw value.
const Reveal = "Reveal"

// readers are, by function, the packages that may call it, and what it reveals. The sensitive package itself defines
// how, so it may call every one.
var readers = map[string]struct {
	what     string
	packages []string
	holds    mark
}{
	"RevealText":       {"raw content", scope.ContentPath, revealed},
	"RevealMedia":      {"raw content", scope.ContentPath, revealed},
	"RevealSecret":     {"a secret", scope.SecretReaders, revealedSecret},
	"RevealIdentifier": {"an opaque push identifier", scope.IdentifierReaders, revealedIdentifier},
}

// Analyzer reports any use of a Reveal function or method of shared/sensitive outside the packages that may call it;
// in those packages, each use of a revealed value that may let it out; and on the content path, each error that may
// have been made outside it leaving it unwrapped, and a generated package.
var Analyzer = &analysis.Analyzer{
	Name: "sensitive",
	Doc: "reports revealing a shared/sensitive value outside its readers: raw content outside server/ingest and " +
		"server/llm, a secret outside the packages that check or use a credential, or an opaque push identifier outside " +
		"server/push/fcm and core/doorbell; in the content path and secret and identifier readers, a revealed value " +
		"going elsewhere than a new sensitive value, its encoder or consumer, or a fact; and in server/ingest and " +
		"server/llm, an error made outside them leaving them without sensitive.NewErr, and generated code",
	Run:      run,
	Requires: []*analysis.Analyzer{given.Analyzer},
}

func run(pass *analysis.Pass) (any, error) {
	if scope.Under(pass.Pkg.Path(), scope.Sensitive) { // it defines how a value is revealed
		return nil, nil
	}
	checkReveals(pass)
	if !scope.Under(pass.Pkg.Path(), slices.Concat(scope.ContentPath, scope.SecretReaders, scope.IdentifierReaders)...) {
		return nil, nil
	}
	x := newIndex(pass)
	var e *errs
	if scope.Under(pass.Pkg.Path(), scope.ContentPath...) {
		checkGenerated(pass)
		e = checkErrors(x)
	}
	checkFlow(x, e)
	return nil, nil
}

// checkGenerated reports a generated package (scope.Generated) on the content path, once, at the package clause of its
// first file outside tests. The content path holds no generated code: the error rule judges the files given indexes,
// which hold none, so an error a generator's code returned there would go unjudged.
func checkGenerated(pass *analysis.Pass) {
	if !scope.Generated(pass.Pkg.Path()) {
		return
	}
	for _, file := range pass.Files {
		if !scope.TestFile(pass, file) {
			pass.Reportf(file.Package, "generated code on the content path, where the error rule does not judge it: "+
				"the content path holds none, so generate it outside server/ingest and server/llm")
			return
		}
	}
}

// checkReveals reports each Reveal function of shared/sensitive used outside the packages that may call it.
func checkReveals(pass *analysis.Pass) {
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			ident, ok := node.(*ast.Ident)
			if !ok {
				return true
			}
			obj := pass.TypesInfo.Uses[ident]
			if obj == nil || obj.Pkg() == nil || obj.Pkg().Path() != scope.Sensitive || !strings.HasPrefix(obj.Name(), Reveal) {
				return true
			}
			reader, known := readers[obj.Name()]
			switch {
			case !known:
				pass.Reportf(ident.Pos(), "%s reveals a sensitive value, and no package may until the sensitive "+
					"analyzer names its readers", obj.Name())
			case !scope.Under(pass.Pkg.Path(), reader.packages...):
				pass.Reportf(ident.Pos(), "%s reveals %s: only %s may", obj.Name(), reader.what, short(reader.packages))
			}
			return true
		})
	}
}

// short names packages as messages do (scope.Short), the last after "and": "server/ingest and server/llm", or
// "server/identity, server/llm and server/replica".
func short(packages []string) string {
	names := make([]string, len(packages))
	for i, pkg := range packages {
		names[i] = scope.Short(pkg)
	}
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}
