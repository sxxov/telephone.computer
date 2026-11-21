package sensitive

import (
	"go/ast"
	"go/token"
	"go/types"
	"maps"
	"slices"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Where a revealed value may go (RFC §7.4, T7), outside tests, in the packages that may reveal one: the content path
// (scope.ContentPath) and the packages that check or use a secret (scope.SecretReaders). A revealed value is what a
// Reveal function the package may call returns; on the content path, also what the request encoder writes (its
// results but an error), what an http.Response's Body holds (an OpenAI answer, which may echo what it was sent), and
// the text and fields of an error made outside the content path (errs.go decides which those are) or made of a revealed
// value.
//
// The rule follows one, within the package, through local variables, by every assignment; range keys and values;
// type-switch bindings; channels, by their sends; the package's struct fields, by field, so that any value of a type
// holding a marked field holds it; another package's struct, whose fields hold what it does; the package's functions,
// by their parameters, results and named results, and what they write through a parameter or the receiver back to
// their callers' arguments; the function literals and functions passed for a function-typed parameter of a function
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
	// revealed is what a Reveal function returned, or an error's text where the error was made outside the content
	// path.
	revealed mark = 1 << iota
	// answered is what an OpenAI answer's body held.
	answered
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
	// vars are the package's variables that hold a revealed value; fields, its struct fields; outs, what a function
	// writes through each parameter; returning and lits, what each function's and function literal's results hold.
	vars, fields, outs map[*types.Var]mark
	returning          map[*types.Func][]mark
	lits               map[*ast.FuncLit][]mark
	// known is what given's index shows of the package: what a call of a function-typed parameter runs
	// (given.Index.Followed) and what another package's call is handed to run (given.Index.FuncArgs). kept are the
	// function literals only followed calls run (given.Index.Kept), and those a pure function runs.
	known *given.Index
	kept  map[*ast.FuncLit]bool
	// sources are each local variable's assignments, and what a range's value ranges over: for a JSON encoder's buffer
	// and for what a local aliases. writing are the locals a write is going through, so an alias's cycle ends.
	sources map[*types.Var][]ast.Expr
	writing map[*types.Var]bool
	// held is what each type holds through its fields, found since fields last changed.
	held    map[types.Type]mark
	changed bool
	// consuming says spread is in a consumer's body (consume.go), whose writes into the package's fields check reports
	// where they are, so they mark no field.
	consuming bool
	// walk and whole are the walks over known (reveal.go); decided is what they decided, deciding_ what is being
	// decided, round in which settling round each was, and grew says this round decided more (deciding).
	walk, whole *given.Walk
	decided     map[heldKey]mark
	byField     map[*types.Var]mark
	wholeField  map[*types.Var]mark
	deciding_   map[heldKey]bool
	round       map[heldKey]int
	rounds      int
	grew        bool
}

// checkFlow reports each use, outside tests, of a revealed value that may let it out. e is the content path's error
// rule, or nil off it.
func checkFlow(x *index, e *errs) {
	f := &flow{
		index: x, errs: e, content: scope.Under(x.pass.Pkg.Path(), scope.ContentPath...), vars: map[*types.Var]mark{},
		fields: map[*types.Var]mark{}, outs: map[*types.Var]mark{}, returning: map[*types.Func][]mark{},
		lits: map[*ast.FuncLit][]mark{}, known: x.pass.ResultOf[given.Analyzer].(*given.Index),
		kept: map[*ast.FuncLit]bool{}, sources: map[*types.Var][]ast.Expr{}, writing: map[*types.Var]bool{},
		held: map[types.Type]mark{},
	}
	bodies := slices.SortedFunc(maps.Values(x.decls), func(a, b *ast.FuncDecl) int { return int(a.Pos() - b.Pos()) })
	for f.changed = true; f.changed; {
		f.changed = false
		for _, decl := range bodies {
			f.consuming = f.consumer(decl)
			ast.Inspect(decl.Body, func(node ast.Node) bool {
				f.spread(node)
				return true
			})
			f.returns(decl)
		}
	}
	f.consuming = false
	f.settle()
	for _, decl := range bodies {
		f.check(decl)
	}
}

// encoder says fn is an encoder or a secret's consumer (scope.Encoders); sender, the one sender (scope.Sender).
func (f *flow) encoder(fn *types.Func) bool {
	return fn != nil && slices.Contains(scope.Encoders, fn.FullName())
}

func (f *flow) sender(fn *types.Func) bool { return fn != nil && fn.FullName() == scope.Sender }

// markVar marks v as holding m, but what its type holds anyway: a variable of a struct whose field is marked holds
// that field's mark alone, so its other fields hold none.
func (f *flow) markVar(v *types.Var, m mark) {
	if v == nil {
		return
	}
	if m &^= f.markedType(v.Type()); m == 0 || f.vars[v]|m == f.vars[v] || names.Boolean(v.Type()) {
		return
	}
	f.vars[v] |= m
	f.changed = true
}

func (f *flow) markField(v *types.Var, m mark) {
	if v = v.Origin(); m == 0 || f.consuming || names.Boolean(v.Type()) {
		return
	}
	if m &^= f.markedType(v.Type()); m == 0 || f.fields[v]|m == f.fields[v] {
		return
	}
	f.fields[v] |= m
	f.changed = true
	clear(f.held)
}

func (f *flow) markOut(v *types.Var, m mark) {
	if m != 0 && f.outs[v]|m != f.outs[v] {
		f.outs[v] |= m
		f.changed = true
	}
}

func (f *flow) markResult(fn *types.Func, i int, m mark) {
	results := fn.Signature().Results()
	if m == 0 || i >= results.Len() {
		return
	}
	if f.returning[fn] == nil {
		f.returning[fn] = make([]mark, results.Len())
	}
	if f.returning[fn][i]|m != f.returning[fn][i] {
		f.returning[fn][i] |= m
		f.changed = true
	}
}

// write marks what lhs names as holding m: a variable, a field and what holds it, or what a pointer, slice, map or
// channel refers to. through says the write goes through lhs into what it refers to, which a parameter's caller sees,
// and so does what a local aliases (aliased): a write through it goes through each variable it was assigned.
func (f *flow) write(lhs ast.Expr, m mark, through bool) {
	if m == 0 {
		return
	}
	info := f.pass.TypesInfo
	switch lhs := ast.Unparen(lhs).(type) {
	case *ast.Ident:
		v, ok := info.ObjectOf(lhs).(*types.Var)
		if !ok || v.IsField() || v.Pkg() != nil && v.Parent() == v.Pkg().Scope() || f.writing[v] {
			return
		}
		f.markVar(v, m)
		if _, param := f.params[v]; through && (param || f.receivers[v] != nil) {
			f.markOut(v, m)
		}
		if through {
			f.writing[v] = true
			for _, source := range f.sources[v] {
				if given.Aliases(info, source) {
					f.write(source, m, true)
				}
			}
			delete(f.writing, v)
		}
		if r, ok := f.results[v]; ok {
			f.markResult(r.fn, r.index, m)
		}
	case *ast.SelectorExpr:
		if sel := info.Selections[lhs]; sel != nil && sel.Kind() == types.FieldVal {
			f.markField(sel.Obj().(*types.Var), m)
			f.write(lhs.X, m, through || sel.Indirect()) // a field through a pointer is the caller's too
		}
	case *ast.IndexExpr:
		f.write(lhs.X, m, through || given.Reference(info.TypeOf(lhs.X)))
	case *ast.SliceExpr:
		f.write(lhs.X, m, through || given.Reference(info.TypeOf(lhs.X)))
	case *ast.StarExpr:
		f.write(lhs.X, m, true)
	case *ast.UnaryExpr:
		if lhs.Op == token.AND {
			f.write(lhs.X, m, through)
		}
	}
}
