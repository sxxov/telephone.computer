// Package given says what a package's code gives each value an analyzer judges, so that each analyzer asks one index
// and one walk rather than working it out again. Its Analyzer indexes a package's files outside tests and generated
// code: what each of a function's own variables is given (by a declaration, an assignment, a range, a type switch, a
// return to a named result), what each tracked parameter is given (by each call), what each of the package's unexported
// struct fields is given (by each store and literal), and what each function, and each function literal called in
// place, returns. A write into part of a variable counts as a value given to it: a field store, an index store (a map's
// key too), a send, append or copy into it, what a buffer's write method or a JSON encoder over a buffer is handed
// (Buffers, encoded), and what a function writes through a parameter, which its caller's argument is given. x op= y and
// x++ give x a value made of x and y, which no constant is.
//
// A write through a local into what it refers to (through a pointer, a map, a slice or a channel) is one through each
// variable, field or element the local was given (ListAliased) too: m := c.seen; m[k] = v gives c.seen the key k.
//
// A variable whose every value the package does not show is open: one whose address is taken (by & or a method's
// pointer receiver, but a call of a buffer's method that keeps no pointer to it), a buffer whose write method is taken
// as a value or called as a method expression, a receiver, an exported field, a parameter of an exported function or
// method, of a method taken as a value, or of a function literal or declared function that runs other than where the
// index sees it (runs.go). A function's parameters are given what its direct calls give them, and an unexported
// method's what each call of an interface method of its name gives them too, as a method's receiver is given each value
// it is selected on; a method expression's call gives the receiver its first argument and the parameters the rest; and
// a function literal's, or a declared function's taken as a value, are given what each call that runs it hands it
// (runs.go): an open one may be given more.
//
// A walk (walk.go) follows a value back through what the index says it is given to its leaves.
package given

import (
	"go/ast"
	"go/token"
	"go/types"
	"reflect"
	"slices"

	"golang.org/x/tools/go/types/typeutil"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/slots"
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
	// writerInputs holds the operands of write calls by their destination's root (FindWriterInputs).
	writerInputs map[*types.Var][]ast.Expr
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
	kept    map[*ast.UnaryExpr]bool // the &target another package's call writes into (FindCallDestination), keeping no pointer
	// declares holds the identifier that declares each variable, or a type switch's binding for a clause's.
	declares map[*types.Var]*ast.Ident
	funcRuns                 // what runs the functions the package hands on (runs.go)
	encodes  []*ast.CallExpr // the calls of a JSON encoder's Encode (encoded)
}

func run(pass *analysis.Pass) (any, error) {
	x := &Index{
		info: pass.TypesInfo, pkg: pass.Pkg, values: map[*types.Var][]value{}, written: map[*types.Var][]ast.Expr{},
		through: map[*types.Var][]ast.Expr{}, open: map[*types.Var]bool{}, late: map[*types.Var]bool{},
		writerInputs: map[*types.Var][]ast.Expr{},
		returns:      map[any][][]value{}, params: map[any][]*types.Var{}, recvs: map[*types.Func]*types.Var{},
		methods: map[string][]*types.Func{}, called: map[*ast.Ident]bool{}, inPlace: map[*ast.FuncLit]bool{},
		kept: map[*ast.UnaryExpr]bool{}, declares: map[*types.Var]*ast.Ident{}, funcRuns: newFuncRuns(),
	}
	for id, obj := range pass.TypesInfo.Defs {
		if v, ok := obj.(*types.Var); ok {
			x.declares[v] = id
		}
	}
	for _, file := range pass.Files {
		if scope.IsTestFile(pass, file) {
			continue
		}
		code := scope.IsCodeFile(pass, file)
		if code {
			x.files = append(x.files, file)
		}
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok {
				x.declare(fn, code)
			}
		}
	}
	for _, file := range x.files {
		x.recordFile(file)
	}
	x.followFields()
	x.recordDeclaredRuns()
	x.followRuns()
	x.trackLiteralRuns()
	x.giveEncoded()
	x.handBack()
	return x, nil
}

// declare records each declaration. For a code file it also tracks its receiver and parameters.
func (x *Index) declare(decl *ast.FuncDecl, code bool) {
	fn, ok := x.info.Defs[decl.Name].(*types.Func)
	if !ok {
		return
	}
	if decl.Body != nil {
		x.decls[fn] = declaration{node: decl, code: code}
	}
	if !code {
		return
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
		x.trackParam(fn, p, fn.Exported())
	}
}

// trackParam notes p as a parameter of key's, given what the package's calls give it, and open too when open: another
// package may give it anything.
func (x *Index) trackParam(key any, p *types.Var, open bool) {
	if open {
		x.open[p] = true
	}
	x.params[key] = append(x.params[key], p)
	x.paramOf[p] = key
	if _, ok := x.values[p]; !ok {
		x.values[p] = []value{}
	}
}

// noteBody notes a function's named results, tracked, and its returns, but those of the literals inside it.
func (x *Index) noteBody(key any, sig *types.Signature, ftype *ast.FuncType, body *ast.BlockStmt) {
	if body == nil {
		return
	}
	n := sig.Results().Len()
	var named []value
	if ftype.Results != nil {
		for _, field := range ftype.Results.List {
			for _, name := range field.Names {
				x.trackDeclared(name) // its zero value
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

// recordFile notes what file gives each tracked variable, and which are open.
func (x *Index) recordFile(file *ast.File) {
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncDecl:
			if fn, ok := x.info.Defs[node.Name].(*types.Func); ok {
				x.markLate(node.Body, node.Type)
				x.noteBody(fn.Origin(), fn.Signature(), node.Type, node.Body)
			}
		case *ast.FuncLit:
			if !x.inPlace[node] { // one called in place was tracked at its call; the rest, once all are recorded
				x.lits = append(x.lits, node)
			}
			x.markLate(node.Body, node.Type)
			x.noteBody(node, x.info.TypeOf(node).(*types.Signature), node.Type, node.Body)
		case *ast.CallExpr:
			x.recordCall(node)
			if place, ok := slots.ReadConverted(x.info, node); ok {
				x.openStructFields(place)
			}
		case *ast.Ident:
			x.recordRunUse(node)
		case *ast.SelectorExpr:
			if x.isAddressed(node) && !x.isKeeping(node) || x.isWriter(node) {
				x.markOpened(node.X) // the method is handed &X, or writes into X what no recorded call shows
			}
			x.giveSelected(node)
		case *ast.AssignStmt:
			x.assignAll(node)
			x.openAssignedFields(node.Rhs, node)
		case *ast.ValueSpec:
			x.openAssignedFields(node.Values, node)
			for i, name := range node.Names {
				switch {
				case len(node.Values) == len(node.Names):
					x.assign(name, value{node.Values[i], -1}, token.DEFINE)
				case len(node.Values) == 1:
					x.assign(name, value{node.Values[0], i}, token.DEFINE)
				default: // var err error: its zero value
					x.trackDeclared(name)
				}
			}
		case *ast.RangeStmt:
			x.recordRange(node)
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
			x.recordReached(node.Chan, node.Value)
		case *ast.CompositeLit:
			x.noteLiteral(node)
		case *ast.UnaryExpr:
			if node.Op == token.AND && !x.kept[node] {
				x.markOpened(node.X)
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

// noteLiteral gives each field of the package's that a struct literal sets its element, by name or by place.
func (x *Index) noteLiteral(lit *ast.CompositeLit) {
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
			field, _ = x.info.ObjectOf(names.FindIdent(kv.Key)).(*types.Var)
			v = kv.Value
		}
		if field != nil && field.Pkg() == x.pkg {
			x.values[field.Origin()] = append(x.values[field.Origin()], value{v, -1})
			x.noteFieldValue(field.Origin(), value{v, -1})
		}
	}
}

// trackDeclared tracks the variable id declares, with its zero value, which holds nothing.
func (x *Index) trackDeclared(id *ast.Ident) {
	if v, ok := x.info.Defs[id].(*types.Var); ok {
		if _, tracked := x.values[v]; !tracked {
			x.values[v] = []value{}
		}
	}
}

// assign gives target v.
func (x *Index) assign(target ast.Expr, v value, _ token.Token) { x.give(target, v, false) }

// isAddressed reports whether sel is a method handed its receiver's address: one with a pointer receiver selected on
// a value that is no pointer.
func (x *Index) isAddressed(sel *ast.SelectorExpr) bool {
	s := x.info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal {
		return false
	}
	_, ptr := s.Obj().(*types.Func).Signature().Recv().Type().(*types.Pointer)
	_, already := x.info.TypeOf(sel.X).Underlying().(*types.Pointer)
	return ptr && !already && !types.IsInterface(x.info.TypeOf(sel.X))
}

// markOpened marks each variable and field expr is reached through as one that may be given anything.
func (x *Index) markOpened(expr ast.Expr) {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		if v, ok := x.info.ObjectOf(expr).(*types.Var); ok {
			x.open[v] = true
		}
	case *ast.SelectorExpr:
		if sel := x.info.Selections[expr]; sel != nil && sel.Kind() == types.FieldVal {
			x.open[sel.Obj().(*types.Var).Origin()] = true
			x.markOpened(expr.X)
		}
	case *ast.IndexExpr:
		x.markOpened(expr.X)
	case *ast.StarExpr:
		x.markOpened(expr.X)
	case *ast.SliceExpr:
		x.markOpened(expr.X)
	}
}

// recordRange records what a range gives its variables: the ranged value's elements, and a map's or channel's keys, or
// a function's yields; an index or a count is a value no expression shows.
func (x *Index) recordRange(node *ast.RangeStmt) {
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

// listReached are the functions a call of fn may run that the index tracks: fn's origin, or for one of the package's
// unexported interface methods each of its methods of that name.
func (x *Index) listReached(fn *types.Func) []*types.Func {
	if recv := fn.Signature().Recv(); recv != nil && types.IsInterface(recv.Type()) {
		if fn.Pkg() == x.pkg && !fn.Exported() {
			return x.methods[fn.Name()]
		}
		return nil
	}
	return []*types.Func{fn.Origin()}
}

// openParams opens the parameters of each function a use of fn other than a call may run.
func (x *Index) openParams(fn *types.Func) {
	for _, target := range x.listReached(fn) {
		for _, p := range x.params[target] {
			x.open[p] = true
		}
	}
}

// markLate marks each named result of a function's type that a deferred call may set after any return: one a function
// literal in its body assigns, and one the body addresses, by & or a method's pointer receiver.
func (x *Index) markLate(body *ast.BlockStmt, ftype *ast.FuncType) {
	named := map[*types.Var]bool{}
	if ftype.Results != nil {
		for _, field := range ftype.Results.List {
			for _, name := range field.Names {
				if v, ok := x.info.Defs[name].(*types.Var); ok {
					named[v] = true
				}
			}
		}
	}
	if body == nil || len(named) == 0 {
		return
	}
	late := func(target ast.Expr) {
		if v := x.FindRoot(target); v != nil && named[v] {
			x.late[v] = true
		}
	}
	ast.Inspect(body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.UnaryExpr:
			if node.Op == token.AND {
				late(node.X)
			}
		case *ast.SelectorExpr:
			if x.isAddressed(node) {
				late(node.X)
			}
		case *ast.FuncLit:
			ast.Inspect(node.Body, func(node ast.Node) bool {
				switch node := node.(type) {
				case *ast.AssignStmt:
					for _, target := range node.Lhs {
						late(target)
					}
				case *ast.IncDecStmt:
					late(node.X)
				case *ast.RangeStmt:
					late(node.Key)
					late(node.Value)
				}
				return true
			})
		}
		return true
	})
}

// FindRoot returns the variable expr names through fields, indexes, slices, dereferences and address-taking, or nil.
func (x *Index) FindRoot(expr ast.Expr) *types.Var {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		v, _ := x.info.ObjectOf(expr).(*types.Var)
		return v
	case *ast.SelectorExpr:
		if sel := x.info.Selections[expr]; sel != nil && sel.Kind() == types.FieldVal {
			return x.FindRoot(expr.X)
		}
	case *ast.IndexExpr:
		return x.FindRoot(expr.X)
	case *ast.StarExpr:
		return x.FindRoot(expr.X)
	case *ast.SliceExpr:
		return x.FindRoot(expr.X)
	case *ast.UnaryExpr:
		if expr.Op == token.AND {
			return x.FindRoot(expr.X)
		}
	}
	return nil
}

// handBack gives what a function writes through each tracked parameter to each value the parameter is given, as to
// a call's argument &err or p, and what is written through a local into what it refers to to each variable, field or
// element it aliases, until none is given more: a function may write through its parameter what its callee wrote
// through its own, or through a local that aliases it.
func (x *Index) handBack() {
	done, reached := map[[2]ast.Expr]bool{}, map[[2]ast.Expr]bool{} // each pass's pairs: only the alias pass reaches
	for added := true; added; {
		added = false
		for v, ws := range x.through {
			if v.Kind() == types.RecvVar && hasFieldsOnly(v.Type()) { // what it writes through itself, its fields hold
				continue // its values hold what was written into their fields, which they do not alias
			}
			for _, w := range ws {
				for _, src := range x.values[v] {
					if !x.isAliasExcluded(v, src) || reached[[2]ast.Expr{src.expr, w}] {
						continue
					}
					reached[[2]ast.Expr{src.expr, w}] = true
					x.give(src.expr, value{w, -1}, true)
					x.recordReached(src.expr, w)
					added = true
				}
			}
		}
		for _, params := range x.params {
			for _, p := range params {
				for _, w := range x.written[p] {
					for _, arg := range x.values[p] {
						if arg.expr == nil || arg.result >= 0 || done[[2]ast.Expr{arg.expr, w}] {
							continue
						}
						done[[2]ast.Expr{arg.expr, w}] = true
						x.give(arg.expr, value{w, -1}, true)
						added = true
					}
				}
			}
		}
	}
}

// Files are the package's files the index holds: its own code, neither tests nor generated (scope.IsCodeFile). A rule
// that judges code by the index judges these, since what the index does not hold it does not show.
func (x *Index) Files() []*ast.File { return x.files }

// IsValued reports whether id, an identifier of the index's files, names what it names other than as the function a
// call calls, through parentheses, a selector and an instantiation (names.FindIdent): a function so named is a value,
// whose calls no expression shows.
func (x *Index) IsValued(id *ast.Ident) bool { return !x.called[id] }

// IsOpened reports whether v may be given a value the package does not show: an open variable, an exported field, a
// field of another package, a package's variable (which the index does not follow), or a function's variable the
// index does not track.
func (x *Index) IsOpened(v *types.Var) bool {
	switch {
	case v.IsField():
		return v.Pkg() != x.pkg || v.Exported() || x.open[v.Origin()]
	case v.Pkg() == nil || v.Parent() == v.Pkg().Scope():
		return true
	}
	_, tracked := x.values[v]
	return x.open[v] || !tracked
}

// ListWritten is what the package writes into a part of v: through a field, an index, a slice, a dereference or a send,
// by append or copy, by a buffer's write method, or through a parameter v was handed to.
func (x *Index) ListWritten(v *types.Var) []ast.Expr { return x.written[v] }

// IsLate reports whether v is a named result a function literal assigns or addresses, which a deferred call may set
// after any return.
func (x *Index) IsLate(v *types.Var) bool { return x.late[v] }

// ListReturns are the values lit's returns give, each once, but those of the literals inside it: what a return names, a
// bare return's named results, and a named result a deferred call may set (IsLate).
func (x *Index) ListReturns(lit *ast.FuncLit) []ast.Expr {
	var all []ast.Expr
	seen := map[ast.Expr]bool{}
	for _, ret := range x.returns[lit] {
		for _, v := range ret {
			if v.expr != nil && !seen[v.expr] {
				seen[v.expr] = true
				all = append(all, v.expr)
			}
		}
	}
	return all
}

// give records v given to target: a variable, a field, or what a pointer, slice, map or channel target refers to,
// which is a write into part of each variable and field it is reached through (part).
func (x *Index) give(target ast.Expr, v value, part bool) {
	switch target := ast.Unparen(target).(type) {
	case *ast.Ident:
		if obj, ok := x.info.ObjectOf(target).(*types.Var); ok && target.Name != "_" && obj.Parent() != x.pkg.Scope() {
			x.values[obj] = append(x.values[obj], v)
			if part && v.expr != nil {
				x.written[obj] = append(x.written[obj], v.expr)
			}
		}
	case *ast.SelectorExpr:
		if sel := x.info.Selections[target]; sel != nil && sel.Kind() == types.FieldVal {
			field := sel.Obj().(*types.Var).Origin()
			if field.Pkg() == x.pkg {
				x.values[field] = append(x.values[field], v)
				x.noteFieldValue(field, v)
			}
			x.give(target.X, v, true)
			if sel.Indirect() {
				x.recordReached(target.X, v.expr)
			}
		}
	case *ast.IndexExpr:
		if _, isMap := x.info.TypeOf(target.X).Underlying().(*types.Map); isMap {
			x.give(target.X, value{target.Index, -1}, true)
			x.recordReached(target.X, target.Index)
		}
		x.give(target.X, v, true)
		if IsReference(x.info.TypeOf(target.X)) {
			x.recordReached(target.X, v.expr)
		}
	case *ast.StarExpr:
		x.give(target.X, v, true)
		x.recordReached(target.X, v.expr)
	case *ast.SliceExpr:
		x.give(target.X, v, true)
		if IsReference(x.info.TypeOf(target.X)) {
			x.recordReached(target.X, v.expr)
		}
	case *ast.UnaryExpr: // a write through &x writes x
		if target.Op == token.AND {
			x.give(target.X, v, part)
		}
	}
}

// recordReached records w written through target, a local, into what it refers to.
func (x *Index) recordReached(target ast.Expr, w ast.Expr) {
	if id, ok := ast.Unparen(target).(*ast.Ident); ok && w != nil {
		if obj, ok := x.info.ObjectOf(id).(*types.Var); ok && id.Name != "_" && obj.Parent() != x.pkg.Scope() {
			x.through[obj] = append(x.through[obj], w)
		}
	}
}

// Buffers are the in-memory buffer types, whose write methods (writesInto) hold what they are given in the buffer.
var Buffers = []string{"bytes.Buffer", "strings.Builder"}

// writeMethods are the names of a buffer's methods that write what they are given into it, ReadFrom what it reads.
var writeMethods = []string{"Write", "WriteByte", "WriteRune", "WriteString", "ReadFrom"}

// keepingMethods are the names of a buffer's methods that neither hand out its storage nor hand it to a reader or a
// writer of the code's, so that one called on a buffer held as a value, which takes its address, keeps no pointer to
// it: its writes but ReadFrom, Grow, Reset, Truncate, Len, Cap, Available, String and the Read and Unread methods.
// Bytes, AvailableBuffer and Next hand out a slice that shares the buffer's storage, and ReadFrom and WriteTo hand it
// to an io.Reader's Read or an io.Writer's Write, which may keep it.
var keepingMethods = []string{
	"Write", "WriteByte", "WriteRune", "WriteString", "Grow", "Reset", "Truncate", "Len", "Cap", "Available", "String",
	"Read", "ReadByte", "ReadBytes", "ReadRune", "ReadString", "UnreadByte", "UnreadRune",
}

// writesInto reports whether fn is one of a buffer's write methods, promoted from an embedded buffer too.
func writesInto(fn *types.Func) bool { return isOfBuffer(fn, writeMethods) }

// isOfBuffer reports whether fn is a buffer's method named one of among, promoted from an embedded buffer too.
func isOfBuffer(fn *types.Func, among []string) bool {
	recv := fn.Signature().Recv()
	if recv == nil || !slices.Contains(among, fn.Name()) {
		return false
	}
	named := names.FindNamed(recv.Type())
	return named != nil && slices.Contains(Buffers, names.FormatFull(named.Obj()))
}

// isKeeping reports whether sel is called, and is a buffer's method that keeps no pointer to it (keepingMethods).
func (x *Index) isKeeping(sel *ast.SelectorExpr) bool {
	fn, ok := x.info.Selections[sel].Obj().(*types.Func)
	return ok && x.called[sel.Sel] && isOfBuffer(fn, keepingMethods)
}

// isWriter reports whether sel is a buffer's write method taken as a value, whose calls write into the buffer what no
// call the index records shows.
func (x *Index) isWriter(sel *ast.SelectorExpr) bool {
	s := x.info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal || x.called[sel.Sel] {
		return false
	}
	fn, ok := s.Obj().(*types.Func)
	return ok && writesInto(fn)
}

// encodeMethod is a JSON encoder's method that writes what it is handed into the writer the encoder was made over.
const encodeMethod = "(*encoding/json.Encoder).Encode"

// giveEncoded gives, once the files are recorded, the buffer each JSON encoder an Encode call is made on was made over
// (FindEncoderBuffer) each value the call is handed, as a buffer's write method does.
func (x *Index) giveEncoded() {
	for _, call := range x.encodes {
		if buf := x.FindEncoderBuffer(ast.Unparen(call.Fun).(*ast.SelectorExpr).X); buf != nil {
			for _, arg := range call.Args {
				x.give(buf, value{arg, -1}, true)
			}
		}
	}
}

// FindEncoderBuffer is the buffer an encoder was made over, or nil: enc is json.NewEncoder(buf) of a buffer (Buffers),
// or a local the package shows every value of (not IsOpened) whose sole value is one.
func (x *Index) FindEncoderBuffer(enc ast.Expr) ast.Expr {
	enc = ast.Unparen(enc)
	if id, ok := enc.(*ast.Ident); ok {
		v, ok := x.info.Uses[id].(*types.Var)
		if !ok || x.IsOpened(v) || len(x.values[v]) != 1 || x.values[v][0].expr == nil || x.values[v][0].result >= 0 {
			return nil
		}
		enc = ast.Unparen(x.values[v][0].expr)
	}
	call, ok := enc.(*ast.CallExpr)
	if !ok || len(call.Args) != 1 || names.FormatFull(typeutil.StaticCallee(x.info, call)) != "encoding/json.NewEncoder" {
		return nil
	}
	if named := names.FindNamed(x.info.TypeOf(call.Args[0])); named != nil && slices.Contains(Buffers, names.FormatFull(named.Obj())) {
		return call.Args[0]
	}
	return nil
}

// giveSelected gives the receiver of each method sel, a method's selection called or not, may run what sel selects it
// on.
func (x *Index) giveSelected(sel *ast.SelectorExpr) {
	s := x.info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal {
		return
	}
	for _, target := range x.listReached(s.Obj().(*types.Func)) {
		if recv := x.recvs[target]; recv != nil {
			x.values[recv] = append(x.values[recv], value{sel.X, -1})
		}
	}
}

// hasFieldsOnly reports whether t, through a pointer, is a struct, so that a write through a value of it is a write
// into one of its fields, which the index tracks by field.
func hasFieldsOnly(t types.Type) bool {
	if ptr, ok := t.Underlying().(*types.Pointer); ok {
		t = ptr.Elem()
	}
	_, ok := t.Underlying().(*types.Struct)
	return ok
}

// IsReference reports whether a value of type t refers to what a write through it changes: a pointer, slice, map or
// channel.
func IsReference(t types.Type) bool {
	switch t.Underlying().(type) {
	case *types.Pointer, *types.Slice, *types.Map, *types.Chan:
		return true
	}
	return false
}

// CanAlias reports whether x names a variable, a field or an element, or takes one's address, so that a variable given
// x refers to what x does: what a write through it changes. A composite literal's address is a new value.
func CanAlias(info *types.Info, x ast.Expr) bool {
	switch x := ast.Unparen(x).(type) {
	case *ast.Ident:
		_, ok := info.ObjectOf(x).(*types.Var)
		return ok
	case *ast.SelectorExpr:
		if sel := info.Selections[x]; sel != nil {
			return sel.Kind() == types.FieldVal
		}
		_, ok := info.ObjectOf(x.Sel).(*types.Var) // another package's variable
		return ok
	case *ast.IndexExpr, *ast.SliceExpr, *ast.StarExpr:
		return true
	case *ast.UnaryExpr:
		return x.Op == token.AND && CanAlias(info, x.X)
	}
	return false
}

// ListAliased are the values v, a local, was given that it may alias (CanAlias), each a variable, a field or an
// element, or its address, which a write through v changes too: by an assignment, a range, or one of a comma-ok's
// values, but not what is written into a part of v.
func (x *Index) ListAliased(v *types.Var) []ast.Expr {
	var aliased []ast.Expr
	for _, val := range x.values[v] {
		if x.isAliasExcluded(v, val) {
			aliased = append(aliased, val.expr)
		}
	}
	return aliased
}

// isAliasExcluded reports whether a value excludes writes into a part of v. A comma-ok's value can alias what it reads,
// but its ok holds nothing.
func (x *Index) isAliasExcluded(v *types.Var, val value) bool {
	return val.expr != nil && val.result <= 0 && CanAlias(x.info, val.expr) && !slices.Contains(x.written[v], val.expr)
}
