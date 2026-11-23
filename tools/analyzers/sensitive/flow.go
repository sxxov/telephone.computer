package sensitive

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/scope"
)

// Where a revealed value may go (RFC §7.4, T7), outside tests, in the packages that may reveal one: the content path
// (scope.ContentPath), the secret readers and the identifier readers. A revealed value is what a
// Reveal function the package may call returns; on the content path, also what the request encoder writes (its
// results but an error), what an http.Response's Body holds (an OpenAI answer, which may echo what it was sent), and
// the text and fields of an error made outside the content path (errs.go decides which those are) or made of a revealed
// value.
//
// The rule follows one, within the package, through local variables, by every assignment; range keys and values;
// type-switch bindings; channels, by their sends; the package's struct fields, by field, so that any value of a type
// holding a field that holds one holds it too; another package's struct, whose fields hold what it does; the
// package's functions, by their parameters, results and named results, and what they write through a parameter or the
// receiver back to their callers' arguments; the function literals and functions passed for a function-typed parameter of a function
// the package only calls; conversions, operators, indexing, slicing and composite literals, maps' keys too; copy and
// append, into the slice they write; the destinations a decoder, errors.As or a Read method writes (given.Destination); the
// functions given.Pure names, which hand back what they are given and run a function literal with it; and the
// buffers. A bool is a fact, and so is a number no conversion of a revealed value made: a length, a count, an index,
// a number parsed or decoded.
//
// It reports one going anywhere else: another package's function but those, the other content-path package's too,
// which follows no parameter of its exported functions; print, println and panic; a call through a function value it
// does not follow; another package's struct, by literal or field; a package variable, a map key, buffer or slice it
// holds too; a function literal's return, unless only calls the rule follows run the literal; and, from a function that
// is exported or used other than called, a return, an assignment to a named result, and a write (a send, a copy, a
// decoder's, a field's through a pointer) through a parameter or the receiver. A write through a local assigned a
// variable, its address, or a field or an element of it, or ranging over one, goes where one through that variable
// would, and is carried up to the callers as one through it is; and so does what the package's functions write
// through the arguments and the receiver they are handed, reported at the call. A pointer a call hands back is not
// followed. What an answer holds may go back to the gateway's caller as the results, but an error, of the calls
// scope.Answers names.
//
// It allows sensitive's wrapping functions; the encoders and the secrets' consumers (scope.Encoders), and the one
// sender (scope.Sender), which sends what the encoder wrote to OpenAI; a buffer that stays, and a JSON encoder made
// over one; and Close and Error. In the bodies of those encoders, consumers and the sender, any other package's
// function but a sink's may take a revealed value, which a sink, a package variable, a field of the package's struct
// and an error may not (consume.go). On the content path, it also reports an error made
// outside it going anywhere but where errs.go follows it (an assignment, a send, a return, a struct of the package's), a
// destination, a builtin, errors' and fmt's error functions, sensitive.NewErr and the content path's functions; its
// methods' and fields' results are followed as revealed values. Reflection's way around the values is nounsafe's to
// report.

// mark says what a value holds.
type mark uint8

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

// buffers are the in-memory buffer types (given.Buffers), whose methods may take a revealed value, which their value
// then holds.
var buffers = given.Buffers

// answerBody is the field an OpenAI answer is read from.
const answerBody = "net/http.Response.Body"

// flow checks one package.
type flow struct {
	*index
	// errs is the content path's error rule, which says which errors were made outside it; nil elsewhere, where
	// content says the package is not on the content path.
	errs    *errs
	content bool
	// known is what given's index shows of the package: what a call of a function-typed parameter or field runs
	// (given.Index.Followed) and what another package's call is handed to run (given.Index.FuncArgs). kept are the
	// function literals a pure function runs (given.Pure), whose returns go back to it.
	known *given.Index
	kept  map[*ast.FuncLit]bool
	// answerTypes are the struct types the named answer calls may return, directly or inside another value.
	answerTypes map[types.Type]bool
	// outs is what the package writes into what each parameter and receiver refers to (settleOuts).
	outs map[*types.Var]mark
	// walks are independent for each kind of value. The content walk also consults answers when reading error text.
	walks  []*revealWalk
	answer *revealWalk
}

// checkFlow reports each use, outside tests, of a revealed value that may let it out. e is the content path's error
// rule, or nil off it.
func checkFlow(x *index, e *errs) {
	f := &flow{
		index: x, errs: e, content: scope.Under(x.pass.Pkg.Path(), scope.ContentPath...),
		known: x.pass.ResultOf[given.Analyzer].(*given.Index), kept: map[*ast.FuncLit]bool{},
	}
	f.answerTypes = f.findAnswerTypes()
	var bodies []*ast.FuncDecl
	for _, decl := range f.known.Declarations() {
		bodies = append(bodies, decl)
	}
	slices.SortFunc(bodies, func(a, b *ast.FuncDecl) int { return int(a.Pos() - b.Pos()) })
	specs := f.packageSpecs()
	roots := make([]ast.Node, 0, len(bodies)+len(specs))
	for _, decl := range bodies {
		roots = append(roots, decl.Body)
	}
	for _, spec := range specs {
		roots = append(roots, spec)
	}
	for _, root := range roots {
		ast.Inspect(root, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok {
				f.keep(call)
			}
			return true
		})
	}
	f.settleWalks()
	f.settleOuts()
	f.checkInitializers()
	for _, spec := range specs {
		f.checkNode(spec, nil, false) // what an initializer hands on, and the bodies of the literals it holds
	}
	for _, decl := range bodies {
		f.check(decl)
	}
}

// packageSpecs are the package variables' declarations with values, in its files outside tests, generated ones
// included, as the function bodies the rule judges are (given.Index.Declarations).
func (f *flow) packageSpecs() []*ast.ValueSpec {
	var specs []*ast.ValueSpec
	for _, file := range f.files {
		for _, decl := range file.Decls {
			gen, ok := decl.(*ast.GenDecl)
			if !ok || gen.Tok != token.VAR {
				continue
			}
			for _, spec := range gen.Specs {
				if spec := spec.(*ast.ValueSpec); len(spec.Values) > 0 {
					specs = append(specs, spec)
				}
			}
		}
	}
	return specs
}

// checkInitializers reports a reveal written to a package variable by its initializer. What the initializer hands on
// elsewhere, and the bodies of the function literals it holds, are judged as a function's body is (checkNode).
func (f *flow) checkInitializers() {
	files := map[*token.File]bool{}
	for _, file := range f.files { // outside tests, as packageSpecs
		files[f.pass.Fset.File(file.Pos())] = true
	}
	for _, initializer := range f.pass.TypesInfo.InitOrder {
		if !files[f.pass.Fset.File(initializer.Rhs.Pos())] {
			continue
		}
		for i, lhs := range initializer.Lhs {
			if lhs.Name() == "_" {
				continue
			}
			if m := f.result(initializer.Rhs, i); m != 0 {
				f.pass.Reportf(initializer.Rhs.Pos(), "%s", f.message(m))
				break
			}
		}
	}
}

// keep notes the function literals another package's pure function runs (kept).
func (f *flow) keep(call *ast.CallExpr) {
	if fn := typeutil.StaticCallee(f.pass.TypesInfo, call); fn == nil || fn.Pkg() == f.pass.Pkg || !given.Pure(fn) {
		return
	}
	callees, _ := f.known.FuncArgs(call)
	for _, callee := range callees {
		if lit, ok := callee.(*ast.FuncLit); ok {
			f.kept[lit] = true
		}
	}
}

// encoder says fn is an encoder or a secret's consumer (scope.Encoders); sender, the one sender (scope.Sender).
func (f *flow) encoder(fn *types.Func) bool {
	return fn != nil && slices.Contains(scope.Encoders, fn.FullName())
}

func (f *flow) sender(fn *types.Func) bool { return fn != nil && fn.FullName() == scope.Sender }
