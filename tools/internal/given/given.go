// Package given says what a package's code gives each value an analyzer judges, so that each analyzer asks one index
// and one walk rather than working it out again. The index holds what each of a function's own variables is given
// (by a declaration or an assignment), what each unexported function's parameter is given (by each of its calls), and
// what each function returns. A variable whose every value the package does not show is open: one whose address is
// taken, one a range assigns, a parameter of an exported function, of a method (which an interface reaches unseen), of
// a function used other than called or of a function literal, and a parameter given another call's results.
//
// A walk follows a value through parentheses, conversions (to an interface or a type with no methods), the variables
// it names, the calls of the package's functions it makes, and the operands of errors.Join and fmt.Errorf, to its
// leaves, and asks the analyzer of each whether it trusts it; nil holds nothing. A cycle of variables or functions
// given each other adds no leaf.
package given

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
)

// Index is what one package's files give its variables and return from its functions.
type Index struct {
	info *types.Info
	pkg  *types.Package
	// values holds each tracked variable's values; a nil value is one no expression shows, as another call's second
	// result or what x += y makes.
	values map[*types.Var][]ast.Expr
	open   map[*types.Var]bool
	// returns holds each of the package's functions' returns, by its origin: each return's results, or nil for a bare
	// return or one of another call's results.
	returns map[*types.Func][][]ast.Expr
	// called holds the identifiers that name a call's function, or method.
	called map[*ast.Ident]bool
}

// New indexes files, a package's files outside its tests and generated code.
func New(pass *analysis.Pass, files []*ast.File) *Index {
	x := &Index{
		info: pass.TypesInfo, pkg: pass.Pkg, values: map[*types.Var][]ast.Expr{}, open: map[*types.Var]bool{},
		returns: map[*types.Func][][]ast.Expr{}, called: map[*ast.Ident]bool{},
	}
	params := map[*types.Func][]*types.Var{} // of the unexported functions, whose calls the package shows
	for _, file := range files {
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok {
				x.declare(fn, params)
			}
		}
	}
	for _, file := range files {
		x.record(file, params)
	}
	return x
}

// declare notes a function's parameters, open or tracked, and its returns.
func (x *Index) declare(decl *ast.FuncDecl, params map[*types.Func][]*types.Var) {
	fn, ok := x.info.Defs[decl.Name].(*types.Func)
	if !ok {
		return
	}
	for p := range fn.Signature().Params().Variables() {
		if decl.Recv == nil && !fn.Exported() {
			params[fn] = append(params[fn], p)
			x.values[p] = []ast.Expr{}
		} else {
			x.open[p] = true
		}
	}
	if decl.Body == nil {
		return
	}
	results := fn.Signature().Results().Len()
	ast.Inspect(decl.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			return false // its returns are its own
		case *ast.ReturnStmt:
			if len(node.Results) == results {
				x.returns[fn] = append(x.returns[fn], node.Results)
			} else {
				x.returns[fn] = append(x.returns[fn], nil)
			}
		}
		return true
	})
}

// record notes what file gives each tracked variable, and which are open.
func (x *Index) record(file *ast.File, params map[*types.Func][]*types.Var) {
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.CallExpr:
			x.called[names.Ident(node.Fun)] = true
			if fn, ok := typeutil.Callee(x.info, node).(*types.Func); ok && params[fn.Origin()] != nil {
				x.call(node, params[fn.Origin()])
			}
		case *ast.Ident:
			if fn, ok := x.info.Uses[node].(*types.Func); ok && params[fn.Origin()] != nil && x.Valued(node) {
				for _, p := range params[fn.Origin()] {
					x.open[p] = true
				}
			}
		case *ast.FuncLit:
			for p := range x.info.TypeOf(node).(*types.Signature).Params().Variables() {
				x.open[p] = true
			}
		case *ast.AssignStmt:
			x.assign(node.Lhs, node.Rhs, node.Tok)
		case *ast.ValueSpec:
			lhs := make([]ast.Expr, len(node.Names))
			for i, name := range node.Names {
				lhs[i] = name
			}
			x.assign(lhs, node.Values, token.DEFINE)
		case *ast.RangeStmt:
			x.opened(node.Key)
			x.opened(node.Value)
		case *ast.UnaryExpr:
			if node.Op == token.AND {
				x.opened(node.X)
			}
		}
		return true
	})
}

// call records what a call gives an unexported function's parameters, a variadic one each of the rest.
func (x *Index) call(call *ast.CallExpr, params []*types.Var) {
	if len(call.Args) == 0 { // a variadic parameter given nothing
		return
	}
	if _, tuple := x.info.TypeOf(call.Args[0]).(*types.Tuple); tuple { // f(g()): no expression shows each
		for _, p := range params {
			x.open[p] = true
		}
		return
	}
	for i, arg := range call.Args {
		p := params[min(i, len(params)-1)]
		x.values[p] = append(x.values[p], arg)
	}
}

// assign records what an assignment, or a declaration (tok DEFINE), gives a function's own variables.
func (x *Index) assign(lhs, rhs []ast.Expr, tok token.Token) {
	for i, target := range lhs {
		id, ok := ast.Unparen(target).(*ast.Ident)
		if !ok {
			continue
		}
		v, ok := x.info.ObjectOf(id).(*types.Var)
		if !ok || v.Parent() == x.pkg.Scope() { // a package's variable, which another package may assign
			continue
		}
		if _, tracked := x.values[v]; !tracked {
			if tok != token.DEFINE || x.info.Defs[id] != v {
				continue // a parameter or a result, which is open or no function's own
			}
			x.values[v] = []ast.Expr{}
		}
		switch {
		case len(rhs) == 0: // var err error: its zero value
		case len(rhs) == len(lhs) && (tok == token.DEFINE || tok == token.ASSIGN):
			x.values[v] = append(x.values[v], rhs[i])
		default:
			x.values[v] = append(x.values[v], nil)
		}
	}
}

// Valued reports whether id, an identifier of the index's files, names what it names other than as the function a
// call calls, through parentheses, a selector and an instantiation (names.Ident): a function so named is a value, whose
// calls no expression shows.
func (x *Index) Valued(id *ast.Ident) bool { return !x.called[id] }

// opened marks the variable expr names, if any, as one that may be given anything.
func (x *Index) opened(expr ast.Expr) {
	if id, ok := ast.Unparen(expr).(*ast.Ident); ok {
		if v, ok := x.info.ObjectOf(id).(*types.Var); ok {
			x.open[v] = true
		}
	}
}

// Walk is one analyzer's walk over an Index. Leaf says whether the analyzer trusts a leaf: a value the walk does not
// follow, such as a constant, a package's variable, another package's call or a number. Open is whether it trusts an
// open variable.
type Walk struct {
	*Index
	Leaf func(ast.Expr) bool
	Open bool
}

// Untrusted is where x reaches a value the walk does not trust, or nil when it reaches none: a leaf Leaf does not
// trust, or the identifier of an open variable (unless Open) or of one given a value no expression shows.
func (w Walk) Untrusted(x ast.Expr) ast.Expr {
	return w.untrusted(x, map[types.Object]bool{})
}

func (w Walk) untrusted(x ast.Expr, visiting map[types.Object]bool) ast.Expr {
	x = ast.Unparen(x)
	switch tv := w.info.Types[x]; {
	case tv.IsNil(): // no value at all
		return nil
	case tv.Value != nil: // a constant, of the type its conversions, if any, give it
		return pick(!w.Leaf(x), x)
	}
	switch x := x.(type) {
	case *ast.Ident:
		if v, ok := w.info.Uses[x].(*types.Var); ok {
			if w.open[v] {
				return pick(!w.Open, x)
			}
			if values, tracked := w.values[v]; tracked {
				return w.all(x, v, values, visiting)
			}
		}
	case *ast.CallExpr:
		if tv := w.info.Types[x.Fun]; tv.IsType() && len(x.Args) == 1 && transparent(tv.Type) {
			return w.untrusted(x.Args[0], visiting)
		}
		fn, _ := typeutil.Callee(w.info, x).(*types.Func)
		switch {
		case fn == nil:
		case names.Full(fn) == "errors.Join" || names.Full(fn) == "fmt.Errorf":
			for _, arg := range x.Args {
				if at := w.untrusted(arg, visiting); at != nil {
					return at
				}
			}
			return nil
		case fn.Pkg() == w.pkg && w.returns[fn.Origin()] != nil:
			if _, tuple := w.info.TypeOf(x).(*types.Tuple); !tuple {
				var values []ast.Expr
				for _, results := range w.returns[fn.Origin()] {
					values = append(values, at(results, 0))
				}
				return w.all(x, fn.Origin(), values, visiting)
			}
		}
	}
	return pick(!w.Leaf(x), x)
}

// all is where one of values, all that obj is given or returns, is untrusted, or nil. One being decided counts as
// trusted: a cycle adds no leaf.
func (w Walk) all(x ast.Expr, obj types.Object, values []ast.Expr, visiting map[types.Object]bool) ast.Expr {
	if visiting[obj] {
		return nil
	}
	visiting[obj] = true
	defer delete(visiting, obj)
	for _, value := range values {
		if value == nil {
			return x
		}
		if at := w.untrusted(value, visiting); at != nil {
			return at
		}
	}
	return nil
}

// transparent says a conversion to t keeps what its operand does: t is an interface, whose value keeps its dynamic
// type and its methods, or a type with no methods. A conversion to a type with methods gives the value an Error or a
// String of that type's, which may print anything, so it is a leaf.
func transparent(t types.Type) bool {
	return types.NewMethodSet(types.NewPointer(t)).Len() == 0 // a pointer to an interface has no methods
}

// at is results[i], or nil when there is none to show.
func at(results []ast.Expr, i int) ast.Expr {
	if i < len(results) {
		return results[i]
	}
	return nil
}

func pick(untrusted bool, x ast.Expr) ast.Expr {
	if untrusted {
		return x
	}
	return nil
}
