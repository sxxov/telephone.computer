package connecterror

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// texts knows what each variable that may hold constant text is given: a function's own variables, and the
// parameters of the package's unexported functions, whose every call the package shows.
type texts struct {
	pass *analysis.Pass
	// given holds each value such a variable is given; a nil value is one no expression shows, as a call's second
	// result or what x += y makes.
	given map[*types.Var][]ast.Expr
	// open are those that may be given anything: addressed, ranged into, or parameters of a function taken as a value.
	open map[*types.Var]bool
	// visiting breaks a cycle of variables given each other, which adds no text.
	visiting map[*types.Var]bool
}

var errorType = types.Universe.Lookup("error").Type()

// checkTexts reports, in files, each Connect error made of what is no constant text, a constructor taken as a value,
// whose calls no rule sees, each sentinel declared with what is none, and each sentinel assigned again or addressed,
// through which it may be.
func checkTexts(pass *analysis.Pass, files []*ast.File) {
	t := &texts{pass: pass, given: map[*types.Var][]ast.Expr{}, open: map[*types.Var]bool{}, visiting: map[*types.Var]bool{}}
	params := map[*types.Func][]*types.Var{}
	for _, file := range files {
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Recv == nil && !fn.Name.IsExported() {
				if obj, ok := pass.TypesInfo.Defs[fn.Name].(*types.Func); ok {
					for p := range obj.Signature().Params().Variables() {
						params[obj] = append(params[obj], p)
						t.given[p] = []ast.Expr{}
					}
				}
			}
		}
	}
	for _, file := range files {
		t.record(file, params)
	}
	for _, file := range files {
		for _, decl := range file.Decls {
			if gen, ok := decl.(*ast.GenDecl); ok && gen.Tok == token.VAR {
				for _, spec := range gen.Specs {
					t.checkSentinels(spec.(*ast.ValueSpec))
				}
			}
		}
		called := map[*ast.Ident]bool{} // the identifiers that name a call's function
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				if fn, ok := pass.TypesInfo.Uses[node].(*types.Func); ok && constructors[names.Full(fn)] && !called[node] {
					pass.Reportf(node.Pos(), "connect.%s taken as a value makes a Connect error whose text no rule sees: "+
						"call it, with constant text", fn.Name())
				}
			case *ast.CallExpr:
				called[names.Ident(node.Fun)] = true
				fn := typeutil.Callee(pass.TypesInfo, node)
				if constructors[names.Full(fn)] && len(node.Args) == 2 && !t.constant(node.Args[1]) {
					pass.Reportf(node.Args[1].Pos(), "connect.%s's error is text the client reads, or for an internal "+
						"error the log: give it a sentinel, errors.New of a constant, or fmt.Errorf of constant text "+
						"that wraps one with %%w", fn.Name())
				}
			case *ast.AssignStmt:
				for _, lhs := range node.Lhs {
					t.checkWrite(lhs, "assigns")
				}
			case *ast.UnaryExpr:
				if node.Op == token.AND {
					t.checkWrite(node.X, "addresses")
				}
			}
			return true
		})
	}
}

// checkWrite reports expr when it names a sentinel, which what does may give other text.
func (t *texts) checkWrite(expr ast.Expr, what string) {
	if v := t.sentinel(expr); v != nil {
		t.pass.Reportf(expr.Pos(), "%s the sentinel %s, whose text a Connect error may carry: a sentinel is given its "+
			"text once, where it is declared", what, v.Name())
	}
}

// record notes what file gives each tracked variable, and which may be given anything.
func (t *texts) record(file *ast.File, params map[*types.Func][]*types.Var) {
	called := map[*ast.Ident]bool{} // the identifiers that name a call's function, or method
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.CallExpr:
			called[names.Ident(node.Fun)] = true
			if fn, ok := typeutil.Callee(t.pass.TypesInfo, node).(*types.Func); ok && params[fn] != nil {
				t.call(node, params[fn])
			}
		case *ast.Ident:
			if fn, ok := t.pass.TypesInfo.Uses[node].(*types.Func); ok && params[fn] != nil && !called[node] {
				for _, p := range params[fn] {
					t.open[p] = true
				}
			}
		case *ast.AssignStmt:
			t.assign(node.Lhs, node.Rhs, node.Tok)
		case *ast.ValueSpec:
			lhs := make([]ast.Expr, len(node.Names))
			for i, name := range node.Names {
				lhs[i] = name
			}
			t.assign(lhs, node.Values, token.DEFINE)
		case *ast.RangeStmt:
			t.opened(node.Key)
			t.opened(node.Value)
		case *ast.UnaryExpr:
			if node.Op == token.AND {
				t.opened(node.X)
			}
		}
		return true
	})
}

// call records what a call gives an unexported function's parameters, a variadic one each of the rest. A variadic
// parameter is a slice, which is never constant text, so f(xs...) needs no more.
func (t *texts) call(call *ast.CallExpr, params []*types.Var) {
	if len(call.Args) == 0 { // a variadic parameter given nothing
		return
	}
	if _, tuple := t.pass.TypesInfo.TypeOf(call.Args[0]).(*types.Tuple); tuple { // f(g()): no expression shows each
		for _, p := range params {
			t.open[p] = true
		}
		return
	}
	for i, arg := range call.Args {
		p := params[min(i, len(params)-1)]
		t.given[p] = append(t.given[p], arg)
	}
}

// assign records what an assignment, or a declaration (tok DEFINE), gives a function's own variables.
func (t *texts) assign(lhs, rhs []ast.Expr, tok token.Token) {
	for i, target := range lhs {
		id, ok := target.(*ast.Ident)
		if !ok {
			continue
		}
		v, ok := t.pass.TypesInfo.ObjectOf(id).(*types.Var)
		if !ok || names.Full(v) != "" { // a package-level variable, which another package may assign
			continue
		}
		if _, tracked := t.given[v]; !tracked {
			if tok != token.DEFINE || t.pass.TypesInfo.Defs[id] != v {
				continue // a parameter of a function that is no unexported one, or a result
			}
			t.given[v] = []ast.Expr{}
		}
		switch {
		case len(rhs) == 0: // var err error: nil, no text
		case len(rhs) == len(lhs) && (tok == token.DEFINE || tok == token.ASSIGN):
			t.given[v] = append(t.given[v], rhs[i])
		default:
			t.given[v] = append(t.given[v], nil)
		}
	}
}

// opened marks the variable expr names, if any, as one that may be given anything.
func (t *texts) opened(expr ast.Expr) {
	if id, ok := ast.Unparen(expr).(*ast.Ident); ok {
		if v, ok := t.pass.TypesInfo.ObjectOf(id).(*types.Var); ok {
			t.open[v] = true
		}
	}
}

// sentinel is the package-level variable typed error that expr names, in any package, or nil. A struct's field, which
// names.Full names too, is a value of its own.
func (t *texts) sentinel(expr ast.Expr) *types.Var {
	id := names.Ident(expr)
	if id == nil {
		return nil
	}
	v, ok := t.pass.TypesInfo.ObjectOf(id).(*types.Var)
	if !ok || v.IsField() || names.Full(v) == "" || !types.Identical(v.Type(), errorType) {
		return nil
	}
	return v
}

// constant reports whether expr is constant text: a constant of a basic type (one of another type may have an Error or
// a String method, which may return anything), a sentinel, errors.New of constant text, fmt.Errorf whose format and
// operands are all constant text, or a variable given only those. A slice, such as fmt.Errorf's operands spread,
// never is, nor is a nil expr.
func (t *texts) constant(expr ast.Expr) bool {
	expr = ast.Unparen(expr)
	tv, ok := t.pass.TypesInfo.Types[expr]
	if _, basic := types.Unalias(tv.Type).(*types.Basic); ok && tv.Value != nil && basic || t.sentinel(expr) != nil {
		return true
	}
	switch expr := expr.(type) {
	case *ast.Ident:
		v, ok := t.pass.TypesInfo.ObjectOf(expr).(*types.Var)
		return ok && t.variable(v)
	case *ast.CallExpr:
		switch names.Full(typeutil.Callee(t.pass.TypesInfo, expr)) {
		case "errors.New", "fmt.Errorf":
			for _, arg := range expr.Args {
				if !t.constant(arg) {
					return false
				}
			}
			return true
		}
	}
	return false
}

// variable reports whether every value v is given is constant text.
func (t *texts) variable(v *types.Var) bool {
	values, tracked := t.given[v]
	if !tracked || t.open[v] {
		return false
	}
	if t.visiting[v] {
		return true
	}
	t.visiting[v] = true
	defer delete(t.visiting, v)
	for _, value := range values {
		if !t.constant(value) { // a nil value, which no expression shows, never is
			return false
		}
	}
	return true
}

// checkSentinels reports a package-level variable typed error that is declared with what is no constant text, as one
// of a call's results is. One given a *connect.Error is check's to report; one declared with no value is nil.
func (t *texts) checkSentinels(spec *ast.ValueSpec) {
	for i, name := range spec.Names {
		if t.sentinel(name) == nil || len(spec.Values) == 0 {
			continue
		}
		value := spec.Values[0]
		if len(spec.Values) == len(spec.Names) {
			value = spec.Values[i]
			if holdsError(t.pass.TypesInfo.TypeOf(value)) || t.constant(value) {
				continue
			}
		}
		t.pass.Reportf(value.Pos(), "%s is a sentinel, whose text a Connect error may carry: declare it with "+
			"errors.New of a constant, or fmt.Errorf of constant text", name.Name)
	}
}
