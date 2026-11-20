// Package given says what a package's code gives each value an analyzer judges, so that each analyzer asks one index
// and one walk rather than working it out again. Its Analyzer indexes a package's files outside tests and generated
// code: what each of a function's own variables is given (by a declaration, an assignment, a range, a type switch, a
// return to a named result), what each tracked parameter is given (by each call), what each of the package's
// unexported struct fields is given (by each store and literal), and what each function, and each function literal
// called in place, returns. A write into part of a variable counts as a value given to it: a field store, an index
// store (a map's key too), a send, append or copy into it, what a buffer's write method is handed (Buffers), and what
// a function writes through a parameter, which its caller's argument is given. x op= y and x++ give x a value made of
// x and y, which no constant is.
//
// A write through a local into what it refers to (through a pointer, a map, a slice or a channel) is one through each
// variable, field or element the local was given (Aliases) too: m := c.seen; m[k] = v gives c.seen the key k.
//
// A variable whose every value the package does not show is open: one whose address is taken (by & or a method's
// pointer receiver, but a call of a buffer's method that keeps no pointer to it), a buffer whose write method is taken
// as a value or called as a method expression, a receiver, an exported field, a parameter of an exported function or method, of a function or
// method taken as a value or method expression, or of a function literal not called in place. A function's parameters
// are given what its direct calls give them, and an unexported method's what each call of an interface method of its
// name gives them too, as a method's receiver is given each value it is selected on: an open one may be given more.
//
// A walk (walk.go) follows a value back through what the index says it is given to its leaves.
package given

import (
	"go/ast"
	"go/token"
	"go/types"
	"reflect"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer indexes a package's files outside its tests and generated code. Its result is the package's *Index: each
// analyzer that asks what the package gives its values requires it, so all ask one index of the same files.
var Analyzer = &analysis.Analyzer{
	Name:       "given",
	Doc:        "indexes what a package's code outside tests and generated code gives each of its values",
	Run:        run,
	ResultType: reflect.TypeFor[*Index](),
}

// value is one value given: expr, or its result'th result when expr is a call that gives several (result < 0 for
// its one value). A nil expr is a value no expression shows.
type value struct {
	expr   ast.Expr
	result int
}

// Index is what one package's files give its variables and return from its functions.
type Index struct {
	info  *types.Info
	pkg   *types.Package
	files []*ast.File
	// values holds each tracked variable's values: a function's own variables, its tracked parameters and named
	// results, and the package's unexported fields.
	values map[*types.Var][]value
	// written holds what is written into a part of each variable, which a write through a parameter hands back;
	// through, what is written through each local into what it refers to, which reaches what the local aliases.
	written map[*types.Var][]ast.Expr
	through map[*types.Var][]ast.Expr
	open    map[*types.Var]bool
	// late holds the named results a function literal assigns or addresses, which a deferred call may set after any
	// return.
	late map[*types.Var]bool
	// returns holds each function's returns, by its origin, or a function literal's: each return's values by result.
	returns map[any][][]value
	// params holds the tracked parameters of each function, by its origin, and of each literal called in place;
	// methods, the package's unexported methods by name.
	params  map[any][]*types.Var
	recvs   map[*types.Func]*types.Var // each method's receiver, by the method, given each value it is selected on
	methods map[string][]*types.Func
	called  map[*ast.Ident]bool // the identifiers that name a call's function, or method
	inPlace map[*ast.FuncLit]bool
	kept    map[*ast.UnaryExpr]bool // the &target another package's call writes into (Destination), keeping no pointer
	// declares holds the identifier that declares each variable, or a type switch's binding for a clause's.
	declares map[*types.Var]*ast.Ident
	// decls holds each declared function with a body; paramOf, each tracked parameter's key in params; valuedVars, the
	// variables used other than as a call's function; followed and keptLits, what Followed and Kept say (runs.go).
	decls      map[*types.Func]*ast.FuncDecl
	paramOf    map[*types.Var]any
	valuedVars map[*types.Var]bool
	followed   map[*types.Var][]ast.Node
	keptLits   map[*ast.FuncLit]bool
}

func run(pass *analysis.Pass) (any, error) {
	x := &Index{
		info: pass.TypesInfo, pkg: pass.Pkg, values: map[*types.Var][]value{}, written: map[*types.Var][]ast.Expr{},
		through: map[*types.Var][]ast.Expr{}, open: map[*types.Var]bool{}, late: map[*types.Var]bool{},
		returns: map[any][][]value{}, params: map[any][]*types.Var{}, recvs: map[*types.Func]*types.Var{},
		methods: map[string][]*types.Func{}, called: map[*ast.Ident]bool{}, inPlace: map[*ast.FuncLit]bool{},
		kept: map[*ast.UnaryExpr]bool{}, declares: map[*types.Var]*ast.Ident{}, decls: map[*types.Func]*ast.FuncDecl{},
		paramOf: map[*types.Var]any{}, valuedVars: map[*types.Var]bool{}, followed: map[*types.Var][]ast.Node{},
		keptLits: map[*ast.FuncLit]bool{},
	}
	for id, obj := range pass.TypesInfo.Defs {
		if v, ok := obj.(*types.Var); ok {
			x.declares[v] = id
		}
	}
	for _, file := range pass.Files {
		if scope.CodeFile(pass, file) {
			x.files = append(x.files, file)
		}
	}
	for _, file := range x.files {
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok {
				x.declare(fn)
			}
		}
	}
	for _, file := range x.files {
		x.record(file)
	}
	x.follow()
	x.handBack()
	return x, nil
}

// declare notes a function's receiver, open and tracked, and its parameters, tracked and maybe open.
func (x *Index) declare(decl *ast.FuncDecl) {
	fn, ok := x.info.Defs[decl.Name].(*types.Func)
	if !ok {
		return
	}
	if decl.Body != nil {
		x.decls[fn] = decl
	}
	sig := fn.Signature()
	if recv := sig.Recv(); recv != nil {
		x.open[recv] = true
		x.recvs[fn] = recv
		if _, ok := x.values[recv]; !ok {
			x.values[recv] = []value{}
		}
		if !fn.Exported() {
			x.methods[fn.Name()] = append(x.methods[fn.Name()], fn)
		}
	}
	for p := range sig.Params().Variables() {
		x.track(fn, p, fn.Exported())
	}
}

// track notes p as a parameter of key's, given what the package's calls give it, and open too when open: another
// package may give it anything.
func (x *Index) track(key any, p *types.Var, open bool) {
	if open {
		x.open[p] = true
	}
	x.params[key] = append(x.params[key], p)
	x.paramOf[p] = key
	if _, ok := x.values[p]; !ok {
		x.values[p] = []value{}
	}
}

// body notes a function's named results, tracked, and its returns, but those of the literals inside it.
func (x *Index) body(key any, sig *types.Signature, ftype *ast.FuncType, body *ast.BlockStmt) {
	if body == nil {
		return
	}
	n := sig.Results().Len()
	var named []value
	if ftype.Results != nil {
		for _, field := range ftype.Results.List {
			for _, name := range field.Names {
				x.declared(name) // its zero value
				named = append(named, value{name, -1})
			}
		}
	}
	x.returns[key] = [][]value{} // a function that never returns returns nothing
	ast.Inspect(body, func(node ast.Node) bool {
		ret, ok := node.(*ast.ReturnStmt)
		if !ok {
			_, lit := node.(*ast.FuncLit)
			return !lit
		}
		values := make([]value, n)
		for i := range values {
			switch {
			case len(ret.Results) == 0 && len(named) == n:
				values[i] = named[i]
			case len(ret.Results) == n:
				values[i] = value{ret.Results[i], -1}
			case len(ret.Results) == 1:
				values[i] = value{ret.Results[0], i}
			}
			if len(named) == n && len(ret.Results) > 0 {
				x.give(named[i].expr, values[i], false) // a return assigns the named results
			}
		}
		x.returns[key] = append(x.returns[key], values)
		return true
	})
	for _, name := range named {
		if v, _ := x.info.Defs[name.expr.(*ast.Ident)].(*types.Var); v != nil && x.late[v] {
			x.returns[key] = append(x.returns[key], named)
			return
		}
	}
}

// record notes what file gives each tracked variable, and which are open.
func (x *Index) record(file *ast.File) {
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncDecl:
			if fn, ok := x.info.Defs[node.Name].(*types.Func); ok {
				x.lateIn(node.Body, node.Type)
				x.body(fn.Origin(), fn.Signature(), node.Type, node.Body)
			}
		case *ast.FuncLit:
			if !x.inPlace[node] { // one called in place was tracked at its call
				for p := range x.info.TypeOf(node).(*types.Signature).Params().Variables() {
					x.open[p] = true
				}
			}
			x.lateIn(node.Body, node.Type)
			x.body(node, x.info.TypeOf(node).(*types.Signature), node.Type, node.Body)
		case *ast.CallExpr:
			x.recordCall(node)
		case *ast.Ident:
			if fn, ok := x.info.Uses[node].(*types.Func); ok && x.Valued(node) {
				x.openParams(fn)
			}
		case *ast.SelectorExpr:
			if x.addressed(node) && !x.keeping(node) || x.writer(node) {
				x.opened(node.X) // the method is handed &X, or writes into X what no recorded call shows
			}
			x.selected(node)
		case *ast.AssignStmt:
			x.assignAll(node)
		case *ast.ValueSpec:
			for i, name := range node.Names {
				switch {
				case len(node.Values) == len(node.Names):
					x.assign(name, value{node.Values[i], -1}, token.DEFINE)
				case len(node.Values) == 1:
					x.assign(name, value{node.Values[0], i}, token.DEFINE)
				default: // var err error: its zero value
					x.declared(name)
				}
			}
		case *ast.RangeStmt:
			x.ranged(node)
		case *ast.TypeSwitchStmt:
			if assign, ok := node.Assign.(*ast.AssignStmt); ok {
				switched := assign.Rhs[0].(*ast.TypeAssertExpr).X
				for _, clause := range node.Body.List {
					if v, ok := x.info.Implicits[clause].(*types.Var); ok {
						x.declares[v] = assign.Lhs[0].(*ast.Ident)
						x.values[v] = append(x.values[v], value{switched, -1})
					}
				}
			}
		case *ast.IncDecStmt:
			op := map[token.Token]token.Token{token.INC: token.ADD, token.DEC: token.SUB}[node.Tok]
			one := &ast.BasicLit{ValuePos: node.TokPos, Kind: token.INT, Value: "1"}
			x.give(node.X, value{&ast.BinaryExpr{X: node.X, OpPos: node.TokPos, Op: op, Y: one}, -1}, false)
		case *ast.SendStmt:
			x.give(node.Chan, value{node.Value, -1}, true)
			x.reach(node.Chan, node.Value)
		case *ast.CompositeLit:
			x.literal(node)
		case *ast.UnaryExpr:
			if node.Op == token.AND && !x.kept[node] {
				x.opened(node.X)
			}
		}
		return true
	})
}

// assignAll records an assignment: each target is given its value, one of a call's results, or for x op= y a value
// made of x and y.
func (x *Index) assignAll(node *ast.AssignStmt) {
	for i, lhs := range node.Lhs {
		switch {
		case node.Tok != token.DEFINE && node.Tok != token.ASSIGN:
			op := token.Token(int(node.Tok) - int(token.ADD_ASSIGN) + int(token.ADD))
			made := &ast.BinaryExpr{X: lhs, OpPos: node.TokPos, Op: op, Y: node.Rhs[0]}
			x.give(lhs, value{made, -1}, false)
		case len(node.Lhs) == len(node.Rhs):
			x.assign(lhs, value{node.Rhs[i], -1}, node.Tok)
		default:
			x.assign(lhs, value{node.Rhs[0], i}, node.Tok)
		}
	}
}

// literal gives each field of the package's that a struct literal sets its element, by name or by place.
func (x *Index) literal(lit *ast.CompositeLit) {
	t := x.info.TypeOf(lit).Underlying()
	if ptr, ok := t.(*types.Pointer); ok { // an element's elided &T
		t = ptr.Elem().Underlying()
	}
	st, ok := t.(*types.Struct)
	if !ok {
		return
	}
	for i, elt := range lit.Elts {
		field, v := st.Field(min(i, st.NumFields()-1)), elt
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			field, _ = x.info.ObjectOf(names.Ident(kv.Key)).(*types.Var)
			v = kv.Value
		}
		if field != nil && field.Pkg() == x.pkg {
			x.values[field.Origin()] = append(x.values[field.Origin()], value{v, -1})
		}
	}
}

// declared tracks the variable id declares, with its zero value, which holds nothing.
func (x *Index) declared(id *ast.Ident) {
	if v, ok := x.info.Defs[id].(*types.Var); ok {
		if _, tracked := x.values[v]; !tracked {
			x.values[v] = []value{}
		}
	}
}

// assign gives target v.
func (x *Index) assign(target ast.Expr, v value, _ token.Token) { x.give(target, v, false) }

// addressed reports whether sel is a method handed its receiver's address: one with a pointer receiver selected on
// a value that is no pointer.
func (x *Index) addressed(sel *ast.SelectorExpr) bool {
	s := x.info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal {
		return false
	}
	_, ptr := s.Obj().(*types.Func).Signature().Recv().Type().(*types.Pointer)
	_, already := x.info.TypeOf(sel.X).Underlying().(*types.Pointer)
	return ptr && !already && !types.IsInterface(x.info.TypeOf(sel.X))
}

// keeping reports whether sel is called, and is a buffer's method that keeps no pointer to it (keeps).
func (x *Index) keeping(sel *ast.SelectorExpr) bool {
	fn, ok := x.info.Selections[sel].Obj().(*types.Func)
	return ok && x.called[sel.Sel] && ofBuffer(fn, keeps)
}

// writer reports whether sel is a buffer's write method taken as a value, whose calls write into the buffer what no
// call the index records shows.
func (x *Index) writer(sel *ast.SelectorExpr) bool {
	s := x.info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal || x.called[sel.Sel] {
		return false
	}
	fn, ok := s.Obj().(*types.Func)
	return ok && writesInto(fn)
}

// opened marks each variable and field expr is reached through as one that may be given anything.
func (x *Index) opened(expr ast.Expr) {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := x.info.ObjectOf(expr).(*types.Var); ok {
			x.open[v] = true
		}
	case *ast.SelectorExpr:
		if sel := x.info.Selections[expr]; sel != nil && sel.Kind() == types.FieldVal {
			x.open[sel.Obj().(*types.Var).Origin()] = true
			x.opened(expr.X)
		}
	case *ast.IndexExpr:
		x.opened(expr.X)
	case *ast.StarExpr:
		x.opened(expr.X)
	case *ast.SliceExpr:
		x.opened(expr.X)
	}
}

// ranged records what a range gives its variables: the ranged value's elements, and a map's or channel's keys, or a
// function's yields; an index or a count is a value no expression shows.
func (x *Index) ranged(node *ast.RangeStmt) {
	tok := node.Tok
	if tok == token.ILLEGAL {
		return
	}
	key := value{node.X, -1}
	switch x.info.TypeOf(node.X).Underlying().(type) {
	case *types.Map, *types.Chan, *types.Signature:
	default:
		key = value{}
	}
	if node.Key != nil {
		x.assign(node.Key, key, tok)
	}
	if node.Value != nil {
		x.assign(node.Value, value{node.X, -1}, tok)
	}
}
