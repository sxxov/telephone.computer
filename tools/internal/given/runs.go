package given

import (
	"go/ast"
	"go/types"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// What runs a function the package hands to a call: another package's pure function (Pure), which runs it with what
// it was given, or a call of a function-typed parameter whose every run the index shows (Followed).

// funcRuns is what the index finds of what runs the functions the package hands on. decls holds each declared function
// with a body; paramOf, each tracked parameter's key in params; valuedVars, the variables used other than as a call's
// function; followed and keptLits, what Followed and Kept say; lits, the literals not called in place; funcs, the
// identifiers that name each of the package's declared functions as a value; passed, the call each such literal or
// identifier is an argument of; varCalls, the calls through each variable; fieldOf, the field each such identifier is
// written into; fields, the fields whose calls Followed follows.
type funcRuns struct {
	decls      map[*types.Func]declaration
	paramOf    map[*types.Var]any
	valuedVars map[*types.Var]bool
	followed   map[*types.Var][]ast.Node
	keptLits   map[*ast.FuncLit]bool
	lits       []*ast.FuncLit
	funcs      map[*types.Func][]*ast.Ident
	passed     map[ast.Node]passing
	varCalls   map[*types.Var][]*ast.CallExpr
	fieldOf    map[*ast.Ident]*types.Var
	fields     map[*types.Var]bool
}

func newFuncRuns() funcRuns {
	return funcRuns{
		decls: map[*types.Func]declaration{}, paramOf: map[*types.Var]any{}, valuedVars: map[*types.Var]bool{},
		followed: map[*types.Var][]ast.Node{}, keptLits: map[*ast.FuncLit]bool{}, funcs: map[*types.Func][]*ast.Ident{},
		passed: map[ast.Node]passing{}, varCalls: map[*types.Var][]*ast.CallExpr{},
		fieldOf: map[*ast.Ident]*types.Var{}, fields: map[*types.Var]bool{},
	}
}

// noteHandedRuns notes the function literals and the functions' identifiers call is handed, and call when it calls
// through a variable.
func (x *Index) noteHandedRuns(call *ast.CallExpr) {
	for i, arg := range call.Args {
		if lit, ok := ast.Unparen(arg).(*ast.FuncLit); ok {
			x.passed[lit] = passing{call, i}
		} else if id := names.FindIdent(arg); id != nil {
			x.passed[id] = passing{call, i}
		}
	}
	if v, ok := typeutil.Callee(x.info, call).(*types.Var); ok {
		x.varCalls[v.Origin()] = append(x.varCalls[v.Origin()], call)
	}
}

// pure are the packages whose functions only compute: what one hands back is made of what it was given. A function
// that returns nothing, or takes a writer, does more than compute (Pure).
var pure = []string{
	"bytes", "encoding/base64", "io", "maps", "math", "regexp", "slices", "strconv", "strings", "time", "unicode",
	"unicode/utf16", "unicode/utf8",
}

// computes are other packages' functions that compute alike: a JSON decoder made over a reader decodes what the
// reader holds.
var computes = []string{
	"encoding/json.Marshal", "encoding/json.MarshalIndent", "encoding/json.Valid", "encoding/json.NewDecoder",
	"errors.Is", "errors.Join", "errors.Unwrap",
}

// RunsPure reports whether fn only computes: a function of a pure package that returns a value and takes no writer, or
// one of computes. A function it takes runs with what it was given (FuncArgs).
func RunsPure(fn *types.Func) bool {
	if slices.Contains(computes, fn.FullName()) {
		return true
	}
	sig := fn.Signature()
	if fn.Pkg() == nil || !slices.Contains(pure, fn.Pkg().Path()) || sig.Results().Len() == 0 {
		return false
	}
	for p := range sig.Params().Variables() {
		t := p.Type()
		if slice, ok := t.(*types.Slice); ok && sig.Variadic() && p == sig.Params().At(sig.Params().Len()-1) {
			t = slice.Elem()
		}
		if isWritable(t) {
			return false
		}
	}
	return true
}

// isWritable reports whether a value of type t has a method that writes into it, so a function that takes one may.
func isWritable(t types.Type) bool {
	for _, name := range []string{"Write", "WriteAt", "WriteString", "WriteByte", "WriteRune"} {
		if obj, _, _ := types.LookupFieldOrMethod(t, true, nil, name); obj != nil {
			if _, ok := obj.(*types.Func); ok {
				return true
			}
		}
	}
	return false
}

// ListRunArgs are the functions a call of another package's function is given, to run with what it was given: function
// literals and the package's declared functions. ok says each function it is given is one of these, or another
// package's declared function, which takes nothing of the package's.
func (x *Index) ListRunArgs(call *ast.CallExpr) (callees []ast.Node, ok bool) {
	for _, arg := range call.Args {
		if _, isFunc := x.info.TypeOf(arg).Underlying().(*types.Signature); !isFunc {
			continue
		}
		if lit, isLit := ast.Unparen(arg).(*ast.FuncLit); isLit {
			callees = append(callees, lit)
			continue
		}
		fn, isFn := x.info.Uses[names.FindIdent(arg)].(*types.Func)
		decl := x.findCodeDeclaration(fn)
		switch {
		case !isFn || fn.Signature().Recv() != nil && fn.Pkg() == x.pkg: // a variable, or a method value
			return nil, false
		case decl != nil:
			callees = append(callees, decl)
		case fn.Pkg() == x.pkg:
			return nil, false
		}
	}
	return callees, true
}

// ListFollowedRuns are the function literals and declarations a call of a function-typed parameter or field may run, or
// none: the parameter is one of a declared function's, which every value it is given shows (not Opened), used only as
// the function its calls call, and each of its values is a function literal or one of the package's declared
// functions; the field is one followFields follows. It reads the index's files only, as every use of a value does, so
// a generated or a test file's call or use counts for nothing: today no generated file shares a package with
// hand-written code, and a test never runs in a release.
func (x *Index) ListFollowedRuns(call *ast.CallExpr) []ast.Node {
	switch fun := ast.Unparen(call.Fun).(type) {
	case *ast.Ident:
		if v, ok := x.info.Uses[fun].(*types.Var); ok {
			return x.followed[v]
		}
	case *ast.SelectorExpr:
		if sel := x.info.Selections[fun]; sel != nil && sel.Kind() == types.FieldVal {
			return x.followed[sel.Obj().(*types.Var).Origin()]
		}
	}
	return nil
}

// IsRunKept reports whether only calls the index follows run lit: it is a value of a parameter whose calls are
// Followed.
func (x *Index) IsRunKept(lit *ast.FuncLit) bool { return x.keptLits[lit] }

// recordRunUse tracks function and variable uses other than a call's function, in the files the index reads.
func (x *Index) recordRunUse(id *ast.Ident) {
	if !x.IsValued(id) {
		return
	}
	switch obj := x.info.Uses[id].(type) {
	case *types.Var:
		x.valuedVars[obj] = true
	case *types.Func:
		if x.findCodeDeclaration(obj) != nil && (obj.Signature().Recv() == nil || x.fieldOf[id] != nil) {
			x.funcs[obj.Origin()] = append(x.funcs[obj.Origin()], id)
		} else {
			x.openParams(obj)
		}
	}
}

// followRuns finds what each followed parameter (ListFollowedRuns) runs, and the literals they keep.
func (x *Index) followRuns() {
	for v, key := range x.paramOf {
		if _, declared := key.(*types.Func); !declared || !x.isClosed(v) {
			continue
		}
		var callees []ast.Node
		for _, g := range x.values[v] {
			callee := x.findFunction(g)
			if callee == nil {
				callees = nil
				break
			}
			callees = append(callees, callee)
		}
		if len(callees) == 0 {
			continue
		}
		x.followed[v] = callees
		for _, callee := range callees {
			if lit, ok := callee.(*ast.FuncLit); ok {
				x.keptLits[lit] = true
			}
		}
	}
}

// findFunction returns the function literal or the package's declared function v is, or nil.
func (x *Index) findFunction(v value) ast.Node {
	if v.expr == nil || v.result >= 0 {
		return nil
	}
	if lit, ok := ast.Unparen(v.expr).(*ast.FuncLit); ok {
		return lit
	}
	if fn, ok := x.info.Uses[names.FindIdent(v.expr)].(*types.Func); ok {
		if decl := x.findCodeDeclaration(fn); decl != nil {
			return decl
		}
	}
	return nil
}

// passing is the call a function literal is an argument of, and its place there.
type passing struct {
	call  *ast.CallExpr
	index int
}

// trackLiteralRuns tracks the parameters of each function literal not called in place whose every run the index sees,
// and opens the rest's: what its parameters are given are what each call that runs it hands it. One handed to another
// package's pure function (Pure), and no other function, is run with every value the call is handed, and its receiver.
// One handed to the package's function, or an unexported interface method's each method, at a parameter each closes
// (isClosed), is run by that parameter's calls, with their arguments.
func (x *Index) trackLiteralRuns() {
	for _, lit := range x.lits {
		params := x.info.TypeOf(lit).(*types.Signature).Params()
		pure, calls, ok := x.findRunners(lit)
		for p := range params.Variables() {
			if ok {
				x.track(lit, p, false)
			} else {
				x.open[p] = true
			}
		}
		if ok {
			x.run(lit, pure, calls)
		}
	}
}

// run gives key's tracked parameters what each of calls hands it, and every value pure.
func (x *Index) run(key any, pure []ast.Expr, calls []*ast.CallExpr) {
	for _, call := range calls {
		x.call(call, key)
	}
	for _, v := range pure {
		for _, p := range x.params[key] {
			x.values[p] = append(x.values[p], value{v, -1})
		}
	}
}

// recordDeclaredRuns gives the parameters of each of the package's declared functions taken as a value what runs it
// hands it, when the index sees every run, as literals does a literal's; it opens the rest's. Opening one function's
// parameters may leave another's handed to it unseen, so it opens until none is left to open.
func (x *Index) recordDeclaredRuns() {
	for opened := true; opened; {
		opened = false
		for fn, ids := range x.funcs {
			for _, id := range ids {
				if _, _, ok := x.findRunners(id); !ok {
					x.openParams(fn)
					delete(x.funcs, fn)
					opened = true
					break
				}
			}
		}
	}
	for fn, ids := range x.funcs {
		for _, id := range ids {
			pure, calls, _ := x.findRunners(id)
			x.run(fn, pure, calls)
		}
	}
}

// findRunners returns what runs f, a function literal or an identifier that names a function, and true, when the index
// sees every run: the values a pure function runs it with, or the calls that run it; or false.
func (x *Index) findRunners(f ast.Node) (pure []ast.Expr, calls []*ast.CallExpr, ok bool) {
	if id, isIdent := f.(*ast.Ident); isIdent {
		if field := x.fieldOf[id]; field != nil {
			return nil, x.varCalls[field], x.fields[field]
		}
		if fn, isFn := x.info.Uses[id].(*types.Func); isFn && fn.Signature().Recv() != nil {
			return nil, nil, false // a method value runs only through a followed field
		}
	}
	at, passed := x.passed[f]
	if !passed {
		return nil, nil, false
	}
	fn, _ := typeutil.Callee(x.info, at.call).(*types.Func)
	var s *types.Selection
	if sel, ok := ast.Unparen(at.call.Fun).(*ast.SelectorExpr); ok {
		s = x.info.Selections[sel]
	}
	index := at.index
	if s != nil && s.Kind() == types.MethodExpr { // its first argument is the receiver
		index--
	}
	switch {
	case fn == nil || index < 0:
		return nil, nil, false
	case fn.Pkg() != x.pkg:
		if !RunsPure(fn) {
			return nil, nil, false
		}
		for i, arg := range at.call.Args {
			_, isFunc := x.info.TypeOf(arg).Underlying().(*types.Signature)
			switch {
			case isFunc && i != at.index: // what another function yields, the literal may be run with too
				return nil, nil, false
			case !isFunc:
				pure = append(pure, arg)
			}
		}
		if s != nil && s.Kind() == types.MethodVal {
			pure = append(pure, ast.Unparen(at.call.Fun).(*ast.SelectorExpr).X)
		}
		return pure, nil, true
	}
	targets := x.listReached(fn)
	for _, target := range targets {
		params := x.params[target]
		if len(params) == 0 || !x.isClosed(params[min(index, len(params)-1)]) {
			return nil, nil, false
		}
		calls = append(calls, x.varCalls[params[min(index, len(params)-1)]]...)
	}
	return nil, calls, len(targets) > 0
}

// isClosed reports whether p, a tracked parameter of a function type, is given only what the package shows, and is used
// only as the function its calls call, so that the index sees every call that runs what it is given.
func (x *Index) isClosed(p *types.Var) bool {
	_, isFunc := p.Type().Underlying().(*types.Signature)
	return isFunc && !x.IsOpened(p) && !x.valuedVars[p]
}

// OpensRunArgument reports whether call gives its i'th argument to a tracked parameter that may be given anything.
// For a multi-result argument i is the result index. A method expression's first argument is the receiver.
func (x *Index) OpensRunArgument(call *ast.CallExpr, i int) bool {
	open := func(key any) bool {
		params := x.params[key]
		return len(params) > 0 && x.IsOpened(params[min(i, len(params)-1)])
	}
	fun := ast.Unparen(call.Fun)
	if sel, ok := fun.(*ast.SelectorExpr); ok {
		if selection := x.info.Selections[sel]; selection != nil && selection.Kind() == types.MethodExpr {
			if i == 0 {
				return false
			}
			i--
		}
	}
	switch fn := typeutil.Callee(x.info, call).(type) {
	case *types.Func:
		for _, target := range x.listReached(fn) {
			if open(target) {
				return true
			}
		}
	case nil:
		if lit, ok := fun.(*ast.FuncLit); ok {
			return open(lit)
		}
	}
	for _, target := range x.ListFollowedRuns(call) {
		switch target := target.(type) {
		case *ast.FuncDecl:
			if open(x.info.Defs[target.Name].(*types.Func).Origin()) {
				return true
			}
		case *ast.FuncLit:
			if open(target) {
				return true
			}
		}
	}
	return false
}
