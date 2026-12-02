package sensitive

import (
	"go/ast"
	"go/token"
	"go/types"
	"slices"
	"strings"

	"telephone.computer/tools/internal/names"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/scope"
)

// Where a revealed value may go (RFC §7.4, T7), outside tests, in the packages that may reveal one: the content path
// (scope.ContentPath), the secret readers and the identifier readers. A revealed value is what a Reveal function the
// package may call returns; on the content path, also what the request encoder writes (its results but an error), what
// an http.Response's Body holds (an OpenAI answer, which may echo what it was sent), and the text and fields of an
// error made outside the content path (errs.go decides which those are) or made of a revealed value.
//
// The rule follows one, within the package, through local variables, by every assignment; range keys and values;
// type-switch bindings; channels, by their sends; the package's struct fields, by field, so that any value of a type
// holding a field that holds one holds it too; another package's struct, whose fields hold what it does; the package's
// functions, by their parameters, results and named results, and what they write through a parameter or the receiver
// back to their callers' arguments; the function literals and functions passed for a function-typed parameter of a
// function the package only calls; conversions, operators, indexing, slicing and composite literals, maps' keys too;
// copy and append, into the slice they write; the destinations a decoder, errors.As or a Read method writes
// (given.FindCallDestination); the functions given.RunsPure names, which hand back what they are given and run a
// function literal with it; and the buffers. A bool is a fact, and so is a number no conversion of a revealed value
// made: a length, a count, an index, a number parsed or decoded.
//
// It reports one going anywhere else: another package's function but those, the other content-path package's too, which
// follows no parameter of its exported functions; print, println and panic; a call through a function value it does not
// follow; another package's struct, by literal or field; a package variable, a map key, buffer or slice it holds too; a
// function literal's return, unless only calls the rule follows run the literal; and, from a function that is exported
// or used other than called, a return, an assignment to a named result, and a write (a send, a copy, a decoder's, a
// field's through a pointer) through a parameter or the receiver. A write through a local assigned a variable, its
// address, or a field or an element of it, or ranging over one, goes where one through that variable would, and is
// carried up to the callers as one through it is; and so does what the package's functions write through the arguments
// and the receiver they are handed, reported at the call. A pointer a call hands back is not followed. What an answer
// holds may go back to the gateway's caller as the results, but an error, of the calls scope.Answers names.
//
// It allows sensitive's wrapping functions; the encoders and the secrets' consumers (scope.Encoders), and the one
// sender (scope.Sender), which sends what the encoder wrote to OpenAI; a buffer that stays, and a JSON encoder made
// over one; and Close and Error. In the bodies of those encoders, consumers and the sender, any other package's
// function but a sink's may take a revealed value, which a sink, a package variable, a field of the package's struct
// and an error may not (consume.go). On the content path, it also reports an error made outside it going anywhere but
// where errs.go follows it (an assignment, a send, a return, a struct of the package's), a destination, a builtin,
// errors' and fmt's error functions, sensitive.WrapErr and the content path's functions; its methods' and fields'
// results are followed as revealed values. Reflection's way around the values is bypass's to report.

// buffers are the in-memory buffer types (given.Buffers), whose methods may take a revealed value, which their value
// then holds.
var buffers = given.Buffers

// flow checks one package.
type flow struct {
	*index
	// errs is the content path's error rule, which says which errors were made outside it; nil elsewhere, where
	// content says the package is not on the content path.
	errs    *errs
	content bool
	// known is what given's index shows of the package: what a call of a function-typed parameter or field runs
	// (given.Index.Followed) and what another package's call is handed to run (given.Index.FuncArgs). kept are the
	// function literals a pure function runs (given.RunsPure), whose returns go back to it.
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
		index: x, errs: e, content: scope.IsUnder(x.pass.Pkg.Path(), scope.ContentPath...),
		known: x.pass.ResultOf[given.Analyzer].(*given.Index), kept: map[*ast.FuncLit]bool{},
	}
	f.answerTypes = f.findAnswerTypes()
	var bodies []*ast.FuncDecl
	for _, decl := range f.known.ListDeclarations() {
		bodies = append(bodies, decl)
	}
	slices.SortFunc(bodies, func(a, b *ast.FuncDecl) int { return int(a.Pos() - b.Pos()) })
	specs := f.listPackageSpecs()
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

// listPackageSpecs returns the package variables' declarations with values, in its files outside tests, generated ones
// included, as the function bodies the rule judges are (given.Index.Declarations).
func (f *flow) listPackageSpecs() []*ast.ValueSpec {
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
	for _, file := range f.files { // outside tests, as listPackageSpecs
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
			if m := f.readResult(initializer.Rhs, i); m != 0 {
				f.pass.Reportf(initializer.Rhs.Pos(), "%s", f.formatMessage(m))
				break
			}
		}
	}
}

// keep notes the function literals another package's pure function runs (kept).
func (f *flow) keep(call *ast.CallExpr) {
	if fn := typeutil.StaticCallee(f.pass.TypesInfo, call); fn == nil || fn.Pkg() == f.pass.Pkg || !given.RunsPure(fn) {
		return
	}
	callees, _ := f.known.ListRunArgs(call)
	for _, callee := range callees {
		if lit, ok := callee.(*ast.FuncLit); ok {
			f.kept[lit] = true
		}
	}
}

// isEncoder says fn is an encoder or a secret's consumer (scope.Encoders); isSender, the one sender (scope.Sender).
func (f *flow) isEncoder(fn *types.Func) bool {
	return fn != nil && slices.Contains(scope.Encoders, fn.FullName())
}

func (f *flow) isSender(fn *types.Func) bool { return fn != nil && fn.FullName() == scope.Sender }

// How the flow rule (flow.go) checks the bodies of the encoders, the secrets' consumers (scope.Encoders) and the
// sender (scope.Sender), whose work is to hand a revealed value to another package as it is.

// isConsumer says decl is an encoder, a secret's consumer or the sender.
func (f *flow) isConsumer(decl *ast.FuncDecl) bool {
	fn, _ := f.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	return f.isEncoder(fn) || f.isSender(fn)
}

// consumes says call is in the body of an encoder, a consumer or the sender, where another package's function may
// take a revealed value and may hand it back: its results hold what it was handed, as a pure function's (judgeCall).
func (f *flow) consumes(call *ast.CallExpr) bool {
	for _, decl := range f.known.ListDeclarations() {
		if decl.Body != nil && decl.Pos() <= call.Pos() && call.End() <= decl.End() {
			return f.isConsumer(decl)
		}
	}
	return false
}

// allowsConsumed says the revealed x may go where its parent, the top of stack, takes it in a consumer's body: into any
// function or method but a sink's (scope.FindSink), another package's too; into a local, or another package's struct;
// and back as a result but an error. A package variable, a field of the package's struct and an error may not take it,
// nor what allowed refuses elsewhere.
func (f *flow) allowsConsumed(x ast.Expr, m mark, stack []ast.Node, fn *types.Func) bool {
	info := f.pass.TypesInfo
	switch parent := stack[len(stack)-1].(type) {
	case *ast.CallExpr:
		if x == parent.Fun || scope.FindSink(info, parent) != "" {
			return x == parent.Fun
		}
		if _, ok := typeutil.Callee(info, parent).(*types.Func); ok {
			return true
		}
		return f.takes(parent, x, m) // a conversion, a builtin, a function value
	case *ast.SelectorExpr: // a method takes its receiver as its call does
		call, ok := stack[len(stack)-2].(*ast.CallExpr)
		return !ok || call.Fun != parent || scope.FindSink(info, call) == ""
	case *ast.KeyValueExpr:
		return !f.isOwn(stack[len(stack)-2].(*ast.CompositeLit))
	case *ast.CompositeLit:
		return !f.isOwn(parent)
	case *ast.AssignStmt:
		if slices.Contains(parent.Lhs, x) {
			return true
		}
		for i, lhs := range parent.Lhs {
			held := m
			if len(parent.Lhs) != len(parent.Rhs) {
				held = f.readResult(x, i)
			} else if parent.Rhs[i] != x {
				continue
			}
			if held != 0 && f.outlives(lhs, held) {
				return false
			}
		}
		return true
	case *ast.ReturnStmt:
		return f.allowsHandBack(x, parent, stack, fn)
	}
	return f.allows(x, m, stack, fn)
}

// outlives says a consumer's write into lhs keeps what it writes past the call: in a field of the package's struct, a
// package variable, or anywhere else stays says leaves, but another package's field of a local.
func (f *flow) outlives(lhs ast.Expr, m mark) bool {
	switch {
	case f.isOwnField(lhs):
		return true
	case f.isForeignField(lhs):
		return f.findLocalRoot(lhs) == nil
	}
	return !f.keepsWrite(lhs, false, m)
}

// allowsConsumedForeign says the error x, made outside the content path, may go where its parent, the top of stack,
// takes it in a consumer's body: into any function or method but a sink's, as a revealed value may, and where
// allowedForeign says.
func (f *flow) allowsConsumedForeign(x ast.Expr, stack []ast.Node) bool {
	info := f.pass.TypesInfo
	if call, ok := stack[len(stack)-1].(*ast.CallExpr); ok && x != call.Fun && scope.FindSink(info, call) == "" {
		if _, ok := typeutil.Callee(info, call).(*types.Func); ok {
			return true
		}
	}
	return f.allowsForeign(x, stack)
}

// allowsHandBack says a consumer's return may hand back x: as a result that holds no error, or as a literal of the
// package's struct, whose fields are checked where the literal sets them.
func (f *flow) allowsHandBack(x ast.Expr, ret *ast.ReturnStmt, stack []ast.Node, fn *types.Func) bool {
	results := fn.Signature().Results()
	for _, node := range slices.Backward(stack) {
		if lit, ok := node.(*ast.FuncLit); ok {
			results = f.pass.TypesInfo.TypeOf(lit).(*types.Signature).Results()
			break
		}
	}
	if len(ret.Results) == results.Len() {
		i := slices.Index(ret.Results, x)
		return !f.holdsError(results.At(i).Type()) || f.isOwnLiteral(x)
	}
	for i := range results.Len() { // return g(): each of its results
		if f.readResult(x, i) != 0 && f.holdsError(results.At(i).Type()) {
			return false
		}
	}
	return true
}

// isOwn says lit is a struct the package declares.
func (f *flow) isOwn(lit *ast.CompositeLit) bool {
	_, isStruct := f.pass.TypesInfo.TypeOf(lit).Underlying().(*types.Struct)
	return isStruct && f.keeps(lit)
}

// isOwnLiteral says x is a literal of a struct the package declares, or its address.
func (f *flow) isOwnLiteral(x ast.Expr) bool {
	if unary, ok := ast.Unparen(x).(*ast.UnaryExpr); ok && unary.Op == token.AND {
		x = unary.X
	}
	lit, ok := ast.Unparen(x).(*ast.CompositeLit)
	return ok && f.isOwn(lit)
}

// isOwnField says a write into lhs goes into a field of a struct the package declares.
func (f *flow) isOwnField(lhs ast.Expr) bool {
	return f.selects(lhs, func(sel *types.Selection) bool {
		return sel != nil && sel.Kind() == types.FieldVal && sel.Obj().Pkg() == f.pass.Pkg
	})
}

// check reports each revealed value in decl that goes where it may leave, as consumed says in a consumer's body, and
// on the content path each error made outside it.
func (f *flow) check(decl *ast.FuncDecl) {
	fn, _ := f.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	f.checkNode(decl.Body, fn, f.isConsumer(decl))
}

// checkNode reports what check does in root, the body of fn (nil for a package variable's declaration), which is a
// consumer's when consumer says so.
func (f *flow) checkNode(root ast.Node, fn *types.Func, consumer bool) {
	allowed, allowedForeign := f.allows, f.allowsForeign
	if consumer {
		allowed, allowedForeign = f.allowsConsumed, f.allowsConsumedForeign
	}
	var stack []ast.Node
	ast.Inspect(root, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		if _, ok := node.(*ast.FuncType); ok || f.pass.TypesInfo.Types[convertExpr(node)].IsType() {
			return false // a type and a literal's parameters hold no value
		}
		if call, ok := node.(*ast.CallExpr); ok {
			f.checkWrites(call)
		}
		if x, ok := node.(ast.Expr); ok && len(stack) > 0 && !f.isName(x, stack[len(stack)-1]) {
			switch m := f.readWalked(x); {
			case m != 0 && (!allowed(x, m, stack, fn) || f.openArgument(x, stack[len(stack)-1])):
				f.pass.Reportf(x.Pos(), "%s", f.formatMessage(m))
			case m == 0 && f.isForeign(x) && !allowedForeign(x, stack):
				f.pass.Reportf(x.Pos(), "an error made outside server/ingest and server/llm goes where it may leave the "+
					"content path, and its text may hold what it was given: wrap it in sensitive.WrapErr first")
			}
		}
		stack = append(stack, node)
		return true
	})
}

func convertExpr(node ast.Node) ast.Expr {
	x, _ := node.(ast.Expr)
	return x
}

// isName says x names what its parent selects or a struct literal sets, and is no value itself.
func (f *flow) isName(x ast.Expr, parent ast.Node) bool {
	switch parent := parent.(type) {
	case *ast.SelectorExpr:
		return x == parent.Sel
	case *ast.KeyValueExpr: // a struct's field, which only a map's or an array's key is not
		return x == parent.Key && f.pass.TypesInfo.Types[x].Type == nil
	}
	return false
}

func (f *flow) formatMessage(m mark) string {
	if f.content {
		return "a revealed value goes where it may leave the content path: only sensitive.NewText, " +
			"sensitive.NewMedia, the request encoder and facts (a length, a comparison) may take one"
	}
	kind := "secret"
	if m&revealedIdentifier != 0 {
		kind = "identifier"
	}
	return "a revealed " + kind + " goes where it may leave: only its consumer (scope.Encoders) and facts (a length, a " +
		"comparison) may take one"
}

// allows says the revealed x, which holds m, may go where its parent, the top of stack, takes it in fn.
func (f *flow) allows(x ast.Expr, m mark, stack []ast.Node, fn *types.Func) bool {
	info := f.pass.TypesInfo
	switch parent := stack[len(stack)-1].(type) {
	case *ast.CallExpr:
		return x == parent.Fun || f.takes(parent, x, m)
	case *ast.SelectorExpr:
		if sel, ok := info.Selections[parent]; !ok || sel.Kind() == types.FieldVal {
			return true
		}
		// a method takes its receiver as its call does; a call that hands back what its receiver holds is judged
		// where its result goes, so that one sink is reported once
		call, ok := stack[len(stack)-2].(*ast.CallExpr)
		return ok && call.Fun == parent && (f.takes(call, x, m) || f.readWalked(call) != 0)
	case *ast.IndexExpr:
		_, isMap := info.TypeOf(parent.X).Underlying().(*types.Map)
		switch stmt := stack[len(stack)-2].(type) {
		case *ast.AssignStmt: // a map's key is kept, in the map
			return !isMap || x != parent.Index || !slices.Contains(stmt.Lhs, ast.Expr(parent)) || f.keepsWrite(parent.X, true, m)
		case *ast.IncDecStmt:
			return !isMap || x != parent.Index || f.keepsWrite(parent.X, true, m)
		}
		return true
	case *ast.BinaryExpr, *ast.UnaryExpr, *ast.ParenExpr, *ast.StarExpr, *ast.SliceExpr, *ast.TypeAssertExpr,
		*ast.ValueSpec, *ast.RangeStmt, *ast.ExprStmt, *ast.SwitchStmt, *ast.CaseClause, *ast.IncDecStmt,
		*ast.GoStmt, *ast.DeferStmt:
		return true
	case *ast.KeyValueExpr:
		return f.keeps(stack[len(stack)-2].(*ast.CompositeLit))
	case *ast.CompositeLit:
		return f.keeps(parent)
	case *ast.SendStmt:
		return x == parent.Chan || f.keepsWrite(parent.Chan, true, m)
	case *ast.AssignStmt:
		if slices.Contains(parent.Lhs, x) {
			return true
		}
		if len(parent.Lhs) == len(parent.Rhs) {
			return f.keepsWrite(parent.Lhs[slices.Index(parent.Rhs, x)], false, m)
		}
		for i, lhs := range parent.Lhs {
			if held := f.readResult(x, i); held != 0 && !f.keepsWrite(lhs, false, held) {
				return false
			}
		}
		return true
	case *ast.ReturnStmt:
		return f.allowsReturn(x, parent, stack, fn)
	}
	return false
}

// allowsReturn says a return may hand back x: from a function literal a followed call runs, or from a function only the
// package calls; and from one of scope.Answers, what an answer holds as a result that is not an error.
func (f *flow) allowsReturn(x ast.Expr, ret *ast.ReturnStmt, stack []ast.Node, fn *types.Func) bool {
	for _, node := range slices.Backward(stack) {
		if lit, ok := node.(*ast.FuncLit); ok {
			return f.kept[lit] || f.known.IsRunKept(lit)
		}
	}
	if !f.open(fn) {
		return true
	}
	if !slices.Contains(scope.Answers, fn.FullName()) {
		return false
	}
	results := fn.Signature().Results()
	answer := func(m mark, i int) bool {
		return m&^answered == 0 && (m == 0 || !f.holdsError(results.At(i).Type()))
	}
	if len(ret.Results) == results.Len() {
		return answer(f.readWalked(x), slices.Index(ret.Results, x))
	}
	for i := range results.Len() { // return g(): each of its results
		if !answer(f.readResult(x, i), i) {
			return false
		}
	}
	return true
}

// keepsWrite says a write into lhs keeps what it writes where the rule follows it: in _, a local variable or what one
// refers to, or an unexported field of the package's own. A write into a package variable or an exposed field leaves;
// so does one into a named result of a function whose callers are unknown, or through its parameters or its
// receiver into what they refer to. A local refers to what each variable or element it was assigned names (aliased),
// so a write through it goes where one through them would. through says the write goes into what lhs refers to.
func (f *flow) keepsWrite(lhs ast.Expr, through bool, m mark) bool {
	return f.keepsWriteIn(lhs, through, m, map[*types.Var]bool{})
}

func (f *flow) keepsWriteIn(lhs ast.Expr, through bool, m mark, seen map[*types.Var]bool) bool {
	if ident, ok := ast.Unparen(lhs).(*ast.Ident); ok && ident.Name == "_" {
		return true
	}
	v := f.findLocalRoot(lhs)
	if v == nil || f.isExposedField(lhs, m) {
		return false
	}
	if r, ok := f.results[v]; ok && f.open(r.fn) {
		return false
	}
	owner, isParam := f.params[v]
	recv := f.receivers[v]
	switch {
	case !through && !f.reaches(lhs):
		return true
	case isParam:
		return !f.open(owner.fn)
	case recv != nil:
		return !f.open(recv)
	case seen[v]:
		return true
	}
	seen[v] = true
	for _, source := range f.known.ListAliased(v) {
		if !f.keepsWriteIn(source, true, m, seen) {
			return false
		}
	}
	return true
}

// findLocalRoot returns the root the flow rule may follow. Package variables leave it at once.
func (f *flow) findLocalRoot(expr ast.Expr) *types.Var {
	v := f.known.FindRoot(expr)
	if v == nil || v.IsField() || v.Pkg() != nil && v.Parent() == v.Pkg().Scope() {
		return nil
	}
	return v
}

// reaches says a write into lhs changes what the variable it names refers to.
func (f *flow) reaches(lhs ast.Expr) bool {
	info := f.pass.TypesInfo
	switch lhs := ast.Unparen(lhs).(type) {
	case *ast.SelectorExpr:
		_, pointer := info.TypeOf(lhs.X).Underlying().(*types.Pointer)
		return pointer || f.reaches(lhs.X)
	case *ast.IndexExpr:
		return given.IsReference(info.TypeOf(lhs.X)) || f.reaches(lhs.X)
	case *ast.SliceExpr:
		return given.IsReference(info.TypeOf(lhs.X)) || f.reaches(lhs.X)
	case *ast.StarExpr:
		return true
	case *ast.UnaryExpr:
		return f.reaches(lhs.X)
	}
	return false
}

// isExposedField says lhs writes into another package's struct or through an exported field of this package's.
// A value that holds only an OpenAI answer may be stored into an answer type on its way to the named returns.
func (f *flow) isExposedField(lhs ast.Expr, m mark) bool {
	return f.selects(lhs, func(sel *types.Selection) bool {
		if sel == nil || sel.Obj().Pkg() != f.pass.Pkg {
			return true
		}
		return sel.Obj().Exported() && (m&^answered != 0 || !f.answerType(sel))
	})
}

// isForeignField says lhs writes into another package's struct.
func (f *flow) isForeignField(lhs ast.Expr) bool {
	return f.selects(lhs, func(sel *types.Selection) bool { return sel == nil || sel.Obj().Pkg() != f.pass.Pkg })
}

// selects says a selector on lhs's path, from lhs down to the variable it writes into, is one that is says of: a
// field's selection, or nil for another package's variable.
func (f *flow) selects(lhs ast.Expr, is func(*types.Selection) bool) bool {
	switch lhs := ast.Unparen(lhs).(type) {
	case *ast.SelectorExpr:
		return is(f.pass.TypesInfo.Selections[lhs]) || f.selects(lhs.X, is)
	case *ast.IndexExpr:
		return f.selects(lhs.X, is)
	case *ast.SliceExpr:
		return f.selects(lhs.X, is)
	case *ast.StarExpr:
		return f.selects(lhs.X, is)
	case *ast.UnaryExpr:
		return f.selects(lhs.X, is)
	}
	return false
}

// keeps says a composite literal may hold a revealed value: a slice, array or map, or a struct the package declares.
func (f *flow) keeps(lit *ast.CompositeLit) bool {
	t := f.pass.TypesInfo.TypeOf(lit)
	st, isStruct := t.Underlying().(*types.Struct)
	if !isStruct {
		return true
	}
	if named := names.FindNamed(t); named != nil {
		return named.Obj().Pkg() == f.pass.Pkg
	}
	return st.NumFields() == 0 || st.Field(0).Pkg() == f.pass.Pkg
}

// takes says call may take the revealed x, an argument or its receiver: a conversion; a builtin other than print,
// println and panic; sensitive's wrapping functions; an encoder or the sender; the package's own functions; a pure
// function; a function that writes into a destination that stays; a buffer that stays, and a JSON encoder made over
// one; a followed call of a function parameter; and Close.
func (f *flow) takes(call *ast.CallExpr, x ast.Expr, m mark) bool {
	info := f.pass.TypesInfo
	if info.Types[call.Fun].IsType() {
		return true
	}
	if b, ok := info.Uses[names.FindIdent(call.Fun)].(*types.Builtin); ok {
		switch b.Name() {
		case "print", "println", "panic":
			return false
		case "copy", "append":
			return x == call.Args[0] || f.keepsWrite(call.Args[0], true, m)
		}
		return true
	}
	fn := typeutil.StaticCallee(info, call)
	sel, _ := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	if i, ok := given.FindCallDestination(info, call); ok {
		return i < len(call.Args) && (x == call.Args[i] || f.keepsWrite(call.Args[i], true, m))
	}
	if sel != nil && (sel.Sel.Name == "Close" || sel.Sel.Name == "Error") && len(call.Args) == 0 && x == sel.X {
		return true // Error's text is followed in turn
	}
	if fn == nil {
		return len(f.known.ListFollowedRuns(call)) > 0
	}
	receiver := ""
	if sel != nil {
		receiver = formatTypeName(info.TypeOf(sel.X))
	}
	switch {
	case fn.Pkg() != nil && fn.Pkg().Path() == scope.Sensitive && strings.HasPrefix(fn.Name(), "New"):
		return true
	case f.isEncoder(fn), f.isSender(fn), fn.Pkg() == f.pass.Pkg, isBinaryMarshal(fn):
		return true
	case slices.Contains(buffers, receiver):
		return given.RunsPure(fn) && f.keepsWrite(sel.X, true, m)
	case fn.FullName() == "encoding/json.NewEncoder":
		return slices.Contains(buffers, formatTypeName(info.TypeOf(call.Args[0])))
	case receiver == "encoding/json.Encoder":
		return f.known.FindEncoderBuffer(sel.X) != nil
	}
	_, followed := f.known.ListRunArgs(call)
	return given.RunsPure(fn) && followed
}

// allowsForeign says the foreign error x may go where its parent, the top of stack, takes it: where errs.go follows
// it (an assignment, a send, a return, a struct of the content path's), to errors' and fmt's error functions, to
// sensitive.WrapErr and to the content path's functions; and its methods and fields, whose results the rule checks.
func (f *flow) allowsForeign(x ast.Expr, stack []ast.Node) bool {
	info := f.pass.TypesInfo
	switch parent := stack[len(stack)-1].(type) {
	case *ast.CallExpr:
		if x == parent.Fun || info.Types[parent.Fun].IsType() {
			return true
		}
		if b, ok := info.Uses[names.FindIdent(parent.Fun)].(*types.Builtin); ok {
			return b.Name() != "print" && b.Name() != "println" && b.Name() != "panic"
		}
		fn := typeutil.StaticCallee(info, parent)
		if i, ok := given.FindCallDestination(info, parent); ok && i < len(parent.Args) && x == parent.Args[i] {
			return true // a destination is written, not read
		}
		if fn == nil {
			return false
		}
		switch fn.FullName() {
		case "errors.Is", "errors.As", "errors.Join", "errors.Unwrap", "fmt.Errorf", scope.Sensitive + ".WrapErr":
			return true
		}
		return isMine(fn)
	case *ast.AssignStmt:
		if slices.Contains(parent.Lhs, x) {
			return true
		}
		for _, lhs := range parent.Lhs {
			if ident, ok := ast.Unparen(lhs).(*ast.Ident); ok && ident.Name == "_" {
				continue
			}
			if f.findLocalRoot(lhs) == nil || f.isExposedField(lhs, revealed) {
				return false
			}
		}
		return true
	case *ast.KeyValueExpr:
		lit := stack[len(stack)-2].(*ast.CompositeLit)
		return f.keeps(lit) || f.holdsError(info.TypeOf(lit))
	case *ast.CompositeLit:
		return f.keeps(parent) || f.holdsError(info.TypeOf(parent))
	case *ast.SelectorExpr, *ast.BinaryExpr, *ast.UnaryExpr, *ast.ParenExpr, *ast.StarExpr, *ast.IndexExpr,
		*ast.SliceExpr, *ast.TypeAssertExpr, *ast.ValueSpec, *ast.RangeStmt, *ast.ExprStmt, *ast.SwitchStmt,
		*ast.TypeSwitchStmt, *ast.CaseClause, *ast.ReturnStmt, *ast.SendStmt, *ast.GoStmt, *ast.DeferStmt:
		return true
	}
	return false
}

// What the package's functions write through their parameters and receivers, which writtenOut reports at a call
// whose arguments do not stay (flowcheck.go).

// readOut is what the package writes into what v, a parameter or a receiver, refers to (outs).
func (f *flow) readOut(v *types.Var) mark { return f.outs[v] }

// settleOuts decides what the package writes into what each parameter and receiver refers to, which its callers'
// arguments then hold: what given's index shows written into it (given.Index.Written), which holds what is written
// through the parameters it is handed to, and what each method called on it, or on a local copy of it (copies), writes
// through its receiver, until none holds more. A write into a value that refers to nothing changes the callee's copy
// alone.
func (f *flow) settleOuts() {
	f.outs = map[*types.Var]mark{}
	var vars []*types.Var
	for v := range f.params {
		vars = append(vars, v)
	}
	for v := range f.receivers {
		vars = append(vars, v)
	}
	for _, v := range vars {
		if refers(v.Type(), map[types.Type]bool{}) {
			for _, w := range f.known.ListWritten(v) {
				f.outs[v] |= f.readWalked(w)
			}
		}
	}
	type handing struct{ from, to *types.Var } // a method called on from writes through its receiver, to
	var hands []handing
	for _, file := range f.files {
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, _ := ast.Unparen(call.Fun).(*ast.SelectorExpr)
			fn := typeutil.StaticCallee(f.pass.TypesInfo, call)
			if sel == nil || fn == nil || fn.Pkg() != f.pass.Pkg || f.pass.TypesInfo.Selections[sel] == nil ||
				f.pass.TypesInfo.Selections[sel].Kind() != types.MethodVal {
				return true
			}
			if v := f.findLocalRoot(sel.X); v != nil && fn.Origin().Signature().Recv() != nil &&
				refers(v.Type(), map[types.Type]bool{}) {
				for _, copied := range f.listCopies(v) {
					hands = append(hands, handing{copied, fn.Origin().Signature().Recv()})
				}
			}
			return true
		})
	}
	for changed := true; changed; {
		changed = false
		for _, h := range hands {
			if f.outs[h.from]|f.outs[h.to] != f.outs[h.from] {
				f.outs[h.from] |= f.outs[h.to]
				changed = true
			}
		}
	}
}

// listCopies returns v and what it refers to as well: each variable a local among them was given and aliases
// (given.Index.Aliased), transitively, as staysIn walks them, so that a write through a local copy of a parameter or a
// receiver goes to it too.
func (f *flow) listCopies(v *types.Var) []*types.Var {
	seen := map[*types.Var]bool{v: true}
	all := []*types.Var{v}
	for i := 0; i < len(all); i++ {
		u := all[i]
		if _, isParam := f.params[u]; isParam || f.receivers[u] != nil {
			continue // its callers' arguments are judged at each call (writtenOut)
		}
		for _, source := range f.known.ListAliased(u) {
			if r := f.findLocalRoot(source); r != nil && !seen[r] {
				seen[r] = true
				all = append(all, r)
			}
		}
	}
	return all
}

// refers says a value of type t refers to what a write through it changes: it is a reference (given.IsReference), an
// interface, or a struct or an array that holds one.
func refers(t types.Type, seen map[types.Type]bool) bool {
	if seen[t] {
		return false
	}
	seen[t] = true
	switch u := t.Underlying().(type) {
	case *types.Interface:
		return true
	case *types.Struct:
		for field := range u.Fields() {
			if refers(field.Type(), seen) {
				return true
			}
		}
		return false
	case *types.Array:
		return refers(u.Elem(), seen)
	}
	return given.IsReference(t)
}

// openArgument reports whether a call gives a revealed value to a parameter that may be given anything.
func (f *flow) openArgument(x ast.Expr, parent ast.Node) bool {
	call, ok := parent.(*ast.CallExpr)
	if !ok {
		return false
	}
	i := slices.Index(call.Args, x)
	if i < 0 {
		return false
	}
	fn := typeutil.StaticCallee(f.pass.TypesInfo, call)
	if f.isEncoder(fn) || f.isSender(fn) {
		return false
	}
	if tuple, ok := f.pass.TypesInfo.TypeOf(x).(*types.Tuple); ok {
		for j := range tuple.Len() {
			if f.known.OpensRunArgument(call, j) && f.readResult(x, j) != 0 {
				return true
			}
		}
		return false
	}
	return f.known.OpensRunArgument(call, i)
}

// checkWrites reports revealed values that a local call writes through its arguments or receiver to where they
// do not stay: a package variable, or an exported function's parameter or receiver.
func (f *flow) checkWrites(call *ast.CallExpr) {
	fn := typeutil.StaticCallee(f.pass.TypesInfo, call)
	if fn == nil || fn.Pkg() != f.pass.Pkg || f.isEncoder(fn) || f.isSender(fn) {
		return
	}
	sig := fn.Origin().Signature()
	if params := sig.Params(); params.Len() > 0 {
		for i, arg := range call.Args {
			if m := f.readOut(params.At(min(i, params.Len()-1))); m != 0 && !f.keepsWrite(arg, true, m) {
				f.pass.Reportf(arg.Pos(), "%s", f.formatMessage(m))
			}
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok && sig.Recv() != nil {
		if m := f.readOut(sig.Recv()); m != 0 && !f.keepsWrite(sel.X, true, m) {
			f.pass.Reportf(sel.X.Pos(), "%s", f.formatMessage(m))
		}
	}
}

// What the flow rule's walks (reveal.go) read of an expression and a call.

// countResults counts a function declaration's or literal's results.
func (f *flow) countResults(callee ast.Node) int {
	switch callee := callee.(type) {
	case *ast.FuncDecl:
		return f.pass.TypesInfo.Defs[callee.Name].(*types.Func).Signature().Results().Len()
	case *ast.FuncLit:
		if sig, ok := f.pass.TypesInfo.TypeOf(callee).(*types.Signature); ok {
			return sig.Results().Len()
		}
	}
	return 0
}

// isForeign says x holds an error made outside the content path (errs.go), whose text may hold what it was given.
func (f *flow) isForeign(x ast.Expr) bool {
	if f.errs == nil {
		return false
	}
	t := f.pass.TypesInfo.TypeOf(x)
	return t != nil && f.holdsError(t) && !f.errs.isClean(x)
}

// What the flow rule (flow.go) reads of a type or a function: which values hold text and which functions reveal.

// reveal marks what a Reveal function the package may call returns. Unauthorized calls are reported separately.
func (f *flow) reveal(fn *types.Func) mark {
	if fn == nil || fn.Pkg() == nil || fn.Pkg().Path() != scope.Sensitive || fn.Signature().Recv() != nil {
		return 0
	}
	reader, ok := readers[fn.Name()]
	if !ok || !scope.IsUnder(f.pass.Pkg.Path(), reader.packages...) {
		return 0
	}
	return reader.holds
}

// settleWalks prepares each provenance walk. Settle answers first so raw error text can consult them.
func (f *flow) settleWalks() {
	if f.content {
		f.answer = f.makeRevealWalk(answered)
		f.walks = append(f.walks, f.answer)
	}
	f.walks = append(f.walks, f.makeRevealWalk(revealed), f.makeRevealWalk(revealedSecret))
	if scope.IsUnder(f.pass.Pkg.Path(), scope.IdentifierReaders...) {
		f.walks = append(f.walks, f.makeRevealWalk(revealedIdentifier))
	}
	for _, walk := range f.walks {
		walk.settle()
	}
}

func (f *flow) readWalked(x ast.Expr) (m mark) {
	for _, walk := range f.walks {
		m |= walk.judgeWalked(x)
	}
	return m
}

func (f *flow) readResult(x ast.Expr, i int) (m mark) {
	for _, walk := range f.walks {
		m |= walk.judgeResult(x, i)
	}
	return m
}
