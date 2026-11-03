package sensitive

import (
	"go/ast"
	"go/types"
	"slices"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Where a revealed value may go (RFC §7.4, T7). In server/ingest and server/llm, a value RevealText or RevealMedia
// returns, and every value made from it (a substring, a conversion, a concatenation, a slice or struct holding it, a
// variable assigned it, a parameter a call passes it to), may only be wrapped again (sensitive.NewText, NewMedia),
// given to the request encoder (scope.Encoders), or reduced to a fact that holds none of it: a length, a comparison,
// a count. On its way it may pass through the content path's own functions, which are checked the same way, through
// the standard library's pure text functions (strings, bytes, unicode, utf8, base64) and through an in-memory buffer
// or JSON encoder over one. Anything else is reported: a log, a print, an error's text, a field of another package's
// type, a package variable, a channel, another package's function, or a return from an exported function, whose
// callers are outside. Tests are not checked.

// pure are the packages whose functions only compute: what they return from a revealed value is revealed too.
var pure = []string{"strings", "bytes", "unicode", "unicode/utf8", "unicode/utf16", "encoding/base64"}

// buffers are the in-memory types whose methods may take a revealed value, which their value then holds.
var buffers = []string{"bytes.Buffer", "strings.Builder"}

// flow checks one content-path package.
type flow struct {
	pass    *analysis.Pass
	tainted map[*types.Var]bool
	// returning are the content path's functions that return a revealed value.
	returning map[*types.Func]bool
	// sources are each local variable's assignments, for an encoder's buffer.
	sources map[*types.Var][]ast.Expr
}

// checkFlow reports each use, outside tests and the request encoder, of a revealed value that may let it out.
func checkFlow(pass *analysis.Pass) {
	f := &flow{
		pass: pass, tainted: map[*types.Var]bool{}, returning: map[*types.Func]bool{}, sources: map[*types.Var][]ast.Expr{},
	}
	var bodies []*ast.FuncDecl
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) {
			continue
		}
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Body != nil && !f.encoder(pass.TypesInfo.Defs[fn.Name]) {
				bodies = append(bodies, fn)
			}
		}
	}
	for changed := true; changed; {
		changed = false
		for _, fn := range bodies {
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				changed = f.spread(node) || changed
				return true
			})
			changed = f.returns(fn) || changed
		}
	}
	for _, fn := range bodies {
		f.check(fn)
	}
}

// encoder says obj is the request encoder.
func (f *flow) encoder(obj types.Object) bool {
	fn, ok := obj.(*types.Func)
	return ok && slices.Contains(scope.Encoders, fn.FullName())
}

// fact says a value of type t holds no content: a bool, a number, an error (whose own rule is errs.go's), or a tuple
// of them.
func fact(t types.Type) bool {
	if tuple, ok := t.(*types.Tuple); ok {
		for v := range tuple.Variables() {
			if !fact(v.Type()) {
				return false
			}
		}
		return true
	}
	if types.Identical(t, errorType) {
		return true
	}
	basic, ok := t.Underlying().(*types.Basic)
	return ok && basic.Info()&(types.IsBoolean|types.IsNumeric) != 0 && basic.Kind() != types.Byte &&
		basic.Kind() != types.Rune
}

// spread marks what node makes revealed: the variables assigned a revealed value, and the parameters a call passes
// one to. It says whether it marked one.
func (f *flow) spread(node ast.Node) bool {
	info := f.pass.TypesInfo
	marked := false
	mark := func(v *types.Var) {
		if v != nil && !f.tainted[v] && !fact(v.Type()) {
			f.tainted[v], marked = true, true
		}
	}
	switch node := node.(type) {
	case *ast.AssignStmt:
		for i, lhs := range node.Lhs {
			rhs := node.Rhs[min(i, len(node.Rhs)-1)]
			if v := root(info, lhs); v != nil {
				if !slices.Contains(f.sources[v], rhs) {
					f.sources[v] = append(f.sources[v], rhs)
				}
				if f.revealed(rhs) {
					mark(v)
				}
			}
		}
	case *ast.ValueSpec:
		for i, name := range node.Names {
			if len(node.Values) > 0 && f.revealed(node.Values[min(i, len(node.Values)-1)]) {
				mark(root(info, name))
			}
		}
	case *ast.RangeStmt:
		if f.revealed(node.X) {
			mark(root(info, node.Key))
			mark(root(info, node.Value))
		}
	case *ast.CallExpr:
		fn := typeutil.StaticCallee(info, node)
		if fn == nil || !mine(fn) || f.encoder(fn) {
			break
		}
		params := fn.Signature().Params()
		for i, arg := range node.Args {
			if f.revealed(arg) && params.Len() > 0 {
				mark(params.At(min(i, params.Len()-1)))
			}
		}
		if sel, ok := ast.Unparen(node.Fun).(*ast.SelectorExpr); ok && fn.Signature().Recv() != nil &&
			f.revealed(sel.X) {
			mark(fn.Signature().Recv())
		}
	}
	if call, ok := node.(*ast.CallExpr); ok {
		f.buffer(call, mark)
	}
	return marked
}

// buffer marks the in-memory buffer a call writes a revealed value into: a buffer's own, or a JSON encoder's over one.
func (f *flow) buffer(call *ast.CallExpr, mark func(*types.Var)) {
	sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	if !ok || !slices.ContainsFunc(call.Args, f.revealed) {
		return
	}
	switch receiver := named(f.pass.TypesInfo.TypeOf(sel.X)); {
	case slices.Contains(buffers, receiver):
		mark(root(f.pass.TypesInfo, sel.X))
	case receiver == "encoding/json.Encoder":
		mark(f.encodesInto(sel.X))
	}
}

// encodesInto is the in-memory buffer a JSON encoder variable was made over, or nil.
func (f *flow) encodesInto(x ast.Expr) *types.Var {
	v := root(f.pass.TypesInfo, x)
	if v == nil || len(f.sources[v]) != 1 {
		return nil
	}
	call, ok := ast.Unparen(f.sources[v][0]).(*ast.CallExpr)
	if !ok || len(call.Args) != 1 {
		return nil
	}
	if fn := typeutil.StaticCallee(f.pass.TypesInfo, call); fn == nil || fn.FullName() != "encoding/json.NewEncoder" {
		return nil
	}
	if buf := root(f.pass.TypesInfo, call.Args[0]); buf != nil && slices.Contains(buffers, named(buf.Type())) {
		return buf
	}
	return nil
}

// named is the package path and name of t's named type, through a pointer, or "".
func named(t types.Type) string {
	if p, ok := t.(*types.Pointer); ok {
		t = p.Elem()
	}
	if n, ok := types.Unalias(t).(*types.Named); ok && n.Obj().Pkg() != nil {
		return n.Obj().Pkg().Path() + "." + n.Obj().Name()
	}
	return ""
}

// root is the local variable an expression names, through fields, elements, dereferences and address-taking, or nil.
func root(info *types.Info, x ast.Expr) *types.Var {
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		if v, ok := info.ObjectOf(x).(*types.Var); ok && !v.IsField() && (v.Pkg() == nil || v.Parent() != v.Pkg().Scope()) {
			return v
		}
	case *ast.SelectorExpr:
		if _, ok := info.Selections[x]; ok {
			return root(info, x.X)
		}
	case *ast.IndexExpr:
		return root(info, x.X)
	case *ast.StarExpr:
		return root(info, x.X)
	case *ast.UnaryExpr:
		return root(info, x.X)
	}
	return nil
}
