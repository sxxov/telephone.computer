// Package sensitive keeps raw content and the server's secrets in shared/sensitive values. They live in them, and they
// print as [redacted]. Only server/ingest and server/llm may reveal raw content, through sensitive.RevealText and
// sensitive.RevealMedia (scope.ContentPath), but for go-server's generated server files (isServerFile), whose reply
// converters reveal a Text into a response's content field after the handler returns (proposal 0048); only the packages
// that check or use a credential may reveal a secret, through sensitive.RevealSecret (scope.SecretReaders). Only the
// push boundaries may reveal an opaque push identifier, through sensitive.RevealIdentifier (scope.IdentifierReaders). A
// reveal anywhere else is reported; any other Reveal function no package may call, until this analyzer names its
// readers. In those packages, a revealed value may only be wrapped again, given to its encoder or consumer, or reduced
// to a fact (flow.go); and on the content path an error made outside it may print what it was given, so each must leave
// it wrapped in sensitive.WrapErr (errs.go), and it holds no generated code, whose errors that rule does not judge.
// Reflection's way around the values is bypass's to report.
package sensitive

import (
	"go/ast"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"

	"go/types"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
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
	replies  bool // go-server's generated server files may call it too (isServerFile)
}{
	"RevealText":       {"raw content", scope.ContentPath, revealed, true},
	"RevealMedia":      {"raw content", scope.ContentPath, revealed, false},
	"RevealSecret":     {"a secret", scope.SecretReaders, revealedSecret, false},
	"RevealIdentifier": {"an opaque push identifier", scope.IdentifierReaders, revealedIdentifier, false},
}

// Analyzer reports any use of a Reveal function or method of shared/sensitive outside the packages that may call it;
// in those packages, each use of a revealed value that may let it out; and on the content path, each error that may
// have been made outside it leaving it unwrapped, and a generated package.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "sensitive",
	Doc: "reports revealing a shared/sensitive value outside its readers: raw content outside server/ingest and " +
		"server/llm, a secret outside the packages that check or use a credential, or an opaque push identifier outside " +
		"server/push/fcm, server/push/apns and core/doorbell; in the content path and secret and identifier readers, a " +
		"revealed value going elsewhere than a new sensitive value, its encoder or consumer, or a fact; and in " +
		"server/ingest and server/llm, an error made outside them leaving them without sensitive.WrapErr, and " +
		"generated code",
	Run:      run,
	Requires: []*analysis.Analyzer{given.Analyzer},
})

func run(pass *analysis.Pass) (any, error) {
	if scope.IsUnder(pass.Pkg.Path(), scope.Sensitive) { // it defines how a value is revealed
		return nil, nil
	}
	checkReveals(pass)
	if !scope.IsUnder(pass.Pkg.Path(), slices.Concat(scope.ContentPath, scope.SecretReaders, scope.IdentifierReaders)...) {
		return nil, nil
	}
	x := newIndex(pass)
	var e *errs
	if scope.IsUnder(pass.Pkg.Path(), scope.ContentPath...) {
		checkGenerated(pass)
		e = checkErrs(x)
	}
	checkFlow(x, e)
	return nil, nil
}

// checkGenerated reports a generated package (scope.IsGenerated) on the content path, once, at the package clause of
// its first file outside tests. The content path holds no generated code: the error rule judges the files given
// indexes, which hold none, so an error a generator's code returned there would go unjudged.
func checkGenerated(pass *analysis.Pass) {
	if !scope.IsGenerated(pass.Pkg.Path()) {
		return
	}
	for _, file := range pass.Files {
		if !scope.IsTestFile(pass, file) {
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
			allowed := scope.IsUnder(pass.Pkg.Path(), reader.packages...) || reader.replies && isServerFile(pass, file)
			switch {
			case !known:
				pass.Reportf(ident.Pos(), "%s reveals a sensitive value, and no package may until the sensitive "+
					"analyzer names its readers", obj.Name())
			case !allowed:
				pass.Reportf(ident.Pos(), "%s reveals %s: only %s may", obj.Name(), reader.what, shortenPackages(reader.packages))
			}
			return true
		})
	}
}

// isServerFile reports whether file is one go-server writes per schema file (scope.ServerFileSuffix): generated, in a
// generated package named for its server. Its name is the file's own, never one a //line directive claims. Its reply
// converters turn a handler's reply into the response once the handler has returned, so a Text revealed there reaches
// only Connect's encoder: no hand-written code holds the response, and check:gen fails a file there that go-server did
// not write.
func isServerFile(pass *analysis.Pass, file *ast.File) bool {
	return strings.HasSuffix(pass.Pkg.Path(), scope.ServerSuffix) && scope.IsGeneratedFile(pass, file) &&
		strings.HasSuffix(pass.Fset.File(file.Package).Name(), scope.ServerFileSuffix)
}

// shortenPackages names packages as messages do (scope.ShortenPath), the last after "and": "server/ingest and
// server/llm", or "server/identity, server/llm and server/replica".
func shortenPackages(packages []string) string {
	names := make([]string, len(packages))
	for i, pkg := range packages {
		names[i] = scope.ShortenPath(pkg)
	}
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

// isMine says obj is declared on the content path.
func isMine(obj types.Object) bool {
	return obj != nil && obj.Pkg() != nil && scope.IsUnder(obj.Pkg().Path(), scope.ContentPath...)
}

// isErrorLike says t is an error or may be one: it, or a pointer to it, implements error, or it is an interface that
// may hold any value (any, another package's named empty interface, or a type parameter any constrains).
func isErrorLike(t types.Type) bool {
	face, ok := t.Underlying().(*types.Interface)
	return types.Implements(t, errorFace) || types.Implements(types.NewPointer(t), errorFace) || ok && face.Empty()
}

// isOwnNamed says holdsError looks into a named type: one of the content path's.
func isOwnNamed(named *types.Named) bool { return isMine(named.Obj()) }

// isTrusted says obj, a function or a package variable the walk does not follow, is the content path's.
func isTrusted(obj types.Object) bool {
	switch obj.(type) {
	case *types.Func, *types.Var:
		return isMine(obj)
	}
	return false
}

// isAbstract says sel names an interface's method, whose implementation may be anyone's.
func isAbstract(sel *types.Selection) bool {
	_, face := sel.Recv().Underlying().(*types.Interface)
	return face && (sel.Kind() == types.MethodVal || sel.Kind() == types.MethodExpr)
}

// isBinaryMarshal reports whether fn serializes a message to bytes. The sink checks the bytes that leave.
func isBinaryMarshal(fn *types.Func) bool {
	switch name := names.FormatFull(fn); name {
	case "google.golang.org/protobuf/proto.Marshal", "(google.golang.org/protobuf/proto.MarshalOptions).Marshal":
		return true
	default:
		return slices.Contains(given.Appenders, name)
	}
}

// mark says what a value holds.
type mark uint8

// answerBody is the field an OpenAI answer is read from.
const answerBody = "net/http.Response.Body"

// isLiteral says x is a composite literal, or its address.
func isLiteral(x ast.Expr) bool {
	switch x := ast.Unparen(x).(type) {
	case *ast.CompositeLit:
		return true
	case *ast.UnaryExpr:
		_, ok := ast.Unparen(x.X).(*ast.CompositeLit)
		return ok
	}
	return false
}

// findResultType returns the type of call's i'th result.
func findResultType(info *types.Info, call *ast.CallExpr, i int) types.Type {
	t := info.TypeOf(call)
	if tuple, ok := t.(*types.Tuple); ok {
		if i >= tuple.Len() {
			return nil
		}
		return tuple.At(i).Type()
	}
	if i > 0 {
		return nil
	}
	return t
}

// formatTypeName returns the full name (names.FormatFull) of the named type t stands for, through an alias and a
// pointer, or "".
func formatTypeName(t types.Type) string {
	if n := names.FindNamed(t); n != nil {
		return names.FormatFull(n.Obj())
	}
	return ""
}

// holdsText says a value of type t may hold text: a string, a byte or a rune, an interface, or a value that holds one,
// in what scope.ListElements finds of t, through named types and type parameters.
func holdsText(t types.Type, seen map[types.Type]bool) bool {
	for _, held := range scope.ListElements(t) {
		if seen[held] {
			continue
		}
		seen[held] = true
		switch u := held.(type) {
		case *types.Basic:
			if !names.IsNumber(u) && !names.IsBoolean(u) && u.Kind() != types.UnsafePointer {
				return true
			}
		case *types.Interface:
			return true
		case *types.Struct:
			for field := range u.Fields() {
				if holdsText(field.Type(), seen) {
					return true
				}
			}
		default: // a named type or a type parameter, through what it stands for
			if holdsText(held.Underlying(), seen) {
				return true
			}
		}
	}
	return false
}

var errorFace = errorType.Underlying().(*types.Interface)

const (
	// revealed is raw content from a Reveal call or the text of an error made off the content path.
	revealed mark = 1 << iota
	// revealedSecret is a credential from a Reveal call.
	revealedSecret
	// answered is what an OpenAI answer's body held.
	answered
	// revealedIdentifier is what RevealIdentifier returned.
	revealedIdentifier
)

var errorType = types.Universe.Lookup("error").Type()
