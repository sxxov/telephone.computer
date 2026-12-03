package given

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"
)

// Walk is one analyzer's walk over an Index: it follows a value back through what the index says the value is given, to
// its leaves, and folds over each (VisitLeaves) or asks the analyzer whether it trusts each (FindUntrusted).
//
// A constant is a leaf whole, and a comma-ok expression's second value, a bool it makes, holds nothing. At each other
// value, Follow, when set, may name the operands the walk follows in the value's place, inside the walk's own visiting
// set: a conversion's operand, say, or ListCallOperands; naming the value itself makes it a leaf. It returns false to
// leave the value to the walk, which then follows a function's variable, or one of the package's unexported fields,
// through each value it is given, and a call of one of the package's functions, or of a function literal called in
// place, through each of its returns, and a followed parameter's call (ListFollowedRuns) through each return of each
// function it may run. An open variable (IsOpened), and one given a value no expression shows, may hold what the
// package does not show: unless Open is set, the expression that names it is a hidden leaf, which the walk does not
// trust; it follows the values the package shows either way, after that leaf. Anything else is a leaf, which Leaf says
// it trusts or not; nil holds nothing. A cycle of values given each other adds no leaf.
type Walk struct {
	*Index
	Follow func(ast.Expr) ([]ast.Expr, bool)
	Leaf   func(ast.Expr) bool
	Open   bool
	// FollowWriterInputs includes direct writer inputs among the values the destination variable holds.
	FollowWriterInputs bool
	memo               *memo
}

// node is a variable, a function or a literal whose values a walk decides, and which of a call's results.
type node struct {
	of     any // a *types.Var, a *types.Func, an *ast.FuncLit, or a followed parameter's *ast.CallExpr
	result int
}

// walkLeaf is one leaf a walk reaches: an expression it does not follow, and which of a call's results (result < 0 for
// its one value, or every one), or, hidden, the expression that names a value the package does not show, which a
// walk that is not Open does not trust.
type walkLeaf struct {
	expr   ast.Expr
	result int
	hidden bool
}

// memo is what a walk has decided: each value's leaves, in the order the walk reaches them, each once. A walk decides
// values as Tarjan's algorithm finds a graph's cycles, so that it follows each value's values once, not once per path
// that reaches it. reached numbers each value in the order the walk reaches it; visiting holds each value reached and
// not yet decided, by its number; low is the least number a cycle came back to from the value being decided. One that
// no cycle came back from below is decided with its cycle's members, the values reached after it still undecided:
// each reaches what it reaches, and it them, so each is decided with its leaves.
type memo struct {
	decided  map[node][]walkLeaf
	visiting map[node]int
	members  []node
	low      int
	reached  int
}

const unreached = int(^uint(0) >> 1)

// VisitLeaves calls yield with each leaf x reaches, once each, in the order the walk reaches them: a constant whole, an
// expression the walk does not follow, with which of its results it is when it is a call that gives several (result
// < 0 for its one value, or for every one), and unless Open, hidden, the expression that names an open variable or a
// variable or a call given a value no expression shows. A hidden leaf may hold what the package does not show, so a
// caller that trusts one does so by name. It asks Leaf nothing. The members of a cycle of values reach the same leaves,
// in the order the walk reached them from the member it reached first, whichever member x names.
func (w *Walk) VisitLeaves(x ast.Expr, yield func(leaf ast.Expr, result int, hidden bool)) {
	w.fold(x, filterOnce(yield))
}

// VisitVarLeaves calls yield with each leaf v reaches, as VisitLeaves does from an expression that names v, the
// identifier that declares v standing for it (a type switch's binding, for a clause's variable): v is one of a
// function's variables, or one of the package's fields. Follow is asked nothing about v itself. It yields nothing for
// another variable.
func (w *Walk) VisitVarLeaves(v *types.Var, yield func(leaf ast.Expr, result int, hidden bool)) {
	if id := w.declares[v.Origin()]; id != nil && v.Pkg() == w.pkg && (v.IsField() || v.Parent() != w.pkg.Scope()) {
		w.startMemo()
		w.addVariable(id, v.Origin(), filterOnce(yield))
	}
}

// VisitResultLeaves calls yield with each leaf x's result'th value reaches, as VisitLeaves does from x: a call's
// result'th result, or a comma-ok expression's value (result 0; its ok, result 1, holds nothing).
func (w *Walk) VisitResultLeaves(x ast.Expr, result int, yield func(leaf ast.Expr, result int, hidden bool)) {
	w.startMemo()
	w.addLeaves(value{x, result}, filterOnce(yield))
}

// VisitReturnLeaves calls yield with each leaf callee's returns reach as its result'th result, as VisitLeaves does from
// a call the walk follows to it: callee is a function declaration or literal of the index's files. A return no
// expression shows yields callee, hidden.
func (w *Walk) VisitReturnLeaves(callee ast.Node, result int, yield func(leaf ast.Expr, result int, hidden bool)) {
	at, ok := callee.(ast.Expr)
	if decl, isDecl := callee.(*ast.FuncDecl); isDecl {
		at, ok = decl.Name, true
	}
	if !ok {
		return
	}
	w.startMemo()
	key := w.findKey(callee)
	w.addAll(at, node{key, result}, w.findResults(key, result), filterOnce(yield))
}

// filterOnce hands yield each leaf once.
func filterOnce(yield func(leaf ast.Expr, result int, hidden bool)) func(walkLeaf) bool {
	seen := map[walkLeaf]bool{}
	return func(l walkLeaf) bool {
		if !seen[l] {
			seen[l] = true
			yield(l.expr, l.result, l.hidden)
		}
		return true
	}
}

// FindUntrusted returns where x reaches a value the walk does not trust, or nil when it reaches none: the first of its
// leaves (VisitLeaves) that names a value the package does not show, or that Leaf does not trust. Within a cycle, that
// is the first in the order of the member the walk reached first, so two members of one cycle name the same leaf.
func (w *Walk) FindUntrusted(x ast.Expr) ast.Expr {
	var at ast.Expr
	w.fold(x, func(l walkLeaf) bool {
		if l.hidden || !w.Leaf(l.expr) {
			at = l.expr
		}
		return at == nil
	})
	return at
}

// fold hands add each leaf x reaches, until add returns false.
func (w *Walk) fold(x ast.Expr, add func(walkLeaf) bool) {
	w.startMemo()
	w.addLeaves(value{x, -1}, add)
}

// startMemo makes the walk's memo, once.
func (w *Walk) startMemo() {
	if w.memo == nil {
		w.memo = &memo{decided: map[node][]walkLeaf{}, visiting: map[node]int{}, low: unreached}
	}
}

// addLeaves hands add each leaf v reaches, and reports whether add took every one.
func (w *Walk) addLeaves(v value, add func(walkLeaf) bool) bool {
	x := ast.Unparen(v.expr)
	switch tv := w.info.Types[x]; {
	case tv.IsNil():
		return true
	case tv.Value != nil: // a constant, whole: what it is made of, such as a conversion's operand, it no longer is
		return add(walkLeaf{x, -1, false})
	case v.result > 0 && !isCall(x): // a comma-ok's ok
		return true
	}
	if w.Follow != nil {
		if operands, ok := w.Follow(x); ok {
			for _, operand := range operands {
				if ast.Unparen(operand) == x {
					if !add(walkLeaf{x, v.result, false}) {
						return false
					}
				} else if !w.addLeaves(value{operand, -1}, add) {
					return false
				}
			}
			return true
		}
	}
	switch x := x.(type) {
	case *ast.Ident:
		if obj, ok := w.info.ObjectOf(x).(*types.Var); ok && !obj.IsField() && obj.Pkg() == w.pkg &&
			obj.Parent() != w.pkg.Scope() {
			return w.addVariable(x, obj, add)
		}
	case *ast.SelectorExpr:
		if sel := w.info.Selections[x]; sel != nil && sel.Kind() == types.FieldVal {
			if field := sel.Obj().(*types.Var).Origin(); field.Pkg() == w.pkg {
				return w.addVariable(x, field, add)
			}
		}
	case *ast.CallExpr:
		if key := w.findCallee(x); key != nil {
			return w.addAll(x, node{key, v.result}, w.findResults(key, v.result), add)
		}
		if callees := w.ListFollowedRuns(x); len(callees) > 0 {
			var values []value
			for _, callee := range callees {
				values = append(values, w.findResults(w.findKey(callee), v.result)...)
			}
			return w.addAll(x, node{x, v.result}, values, add)
		}
	}
	return add(walkLeaf{x, v.result, false})
}

func isCall(x ast.Expr) bool {
	_, ok := x.(*ast.CallExpr)
	return ok
}

// addVariable hands add the leaves v, which x names, reaches: unless Open, first x, hidden, when v is open.
func (w *Walk) addVariable(x ast.Expr, v *types.Var, add func(walkLeaf) bool) bool {
	if !w.Open && w.IsOpened(v) && !add(walkLeaf{x, -1, true}) {
		return false
	}
	key := node{v, -1}
	values := w.values[v]
	if inputs := w.writerInputs[v]; w.FollowWriterInputs && len(inputs) > 0 {
		if decided, ok := w.memo.decided[key]; ok {
			return addEach(decided, add)
		}
		values = append(make([]value, 0, len(values)+len(inputs)), values...)
		for _, input := range inputs {
			values = append(values, value{input, -1})
		}
	}
	return w.addAll(x, key, values, add)
}

// findCallee returns the function literal call calls in place, or the package's function it calls, by its origin, or
// nil.
func (w *Walk) findCallee(call *ast.CallExpr) any {
	if lit, ok := ast.Unparen(call.Fun).(*ast.FuncLit); ok {
		return lit
	}
	if fn, ok := typeutil.Callee(w.info, call).(*types.Func); ok && fn.Pkg() == w.pkg {
		if _, ok := w.returns[fn.Origin()]; ok {
			return fn.Origin()
		}
	}
	return nil
}

// findKey returns what the index holds a followed function's returns by: a literal, or a declaration's function's
// origin.
func (w *Walk) findKey(callee ast.Node) any {
	if decl, ok := callee.(*ast.FuncDecl); ok {
		return w.info.Defs[decl.Name].(*types.Func).Origin()
	}
	return callee
}

// findResults returns what key's returns give as its result'th result, or as every one for result < 0.
func (w *Walk) findResults(key any, result int) []value {
	var values []value
	for _, ret := range w.returns[key] {
		for i, v := range ret {
			if result < 0 || i == result {
				values = append(values, v)
			}
		}
	}
	return values
}

// addAll hands add the leaves values, all that key is given or returns, reach; x names a value no expression shows. One
// reached and not yet decided adds none: a cycle adds no leaf, and a cycle's member hands its leaves to the value it
// was reached from, which hands them on to the value the cycle came back to.
func (w *Walk) addAll(x ast.Expr, key node, values []value, add func(walkLeaf) bool) bool {
	m := w.memo
	if decided, ok := m.decided[key]; ok {
		return addEach(decided, add)
	}
	if at, ok := m.visiting[key]; ok {
		m.low = min(m.low, at)
		return true
	}
	at, outer, members := m.reached, m.low, len(m.members)
	m.reached++
	m.visiting[key], m.low = at, unreached
	m.members = append(m.members, key)
	var found []walkLeaf
	seen := map[walkLeaf]bool{}
	collect := func(l walkLeaf) bool {
		if !seen[l] {
			seen[l] = true
			found = append(found, l)
		}
		return true
	}
	for _, v := range values {
		switch {
		case v.expr != nil:
			w.addLeaves(v, collect)
		case !w.Open: // a value no expression shows, which an Open walk trusts as it does an open variable's
			collect(walkLeaf{x, key.result, true})
		}
	}
	if m.low >= at { // no cycle came back to a value reached before this one: it and its cycle's members are decided
		for _, member := range m.members[members:] {
			delete(m.visiting, member)
			m.decided[member] = found
		}
		m.members, m.low = m.members[:members], unreached
	}
	m.low = min(m.low, outer)
	return addEach(found, add)
}

// addEach hands add each of leaves, and reports whether it took every one.
func addEach(leaves []walkLeaf, add func(walkLeaf) bool) bool {
	for _, l := range leaves {
		if !add(l) {
			return false
		}
	}
	return true
}
