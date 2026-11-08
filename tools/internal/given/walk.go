package given

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"
)

// Walk is one analyzer's walk over an Index: it follows a value back through what the index says the value is given,
// to its leaves, and asks the analyzer whether it trusts each.
//
// A constant is a leaf whole. At each other value, Follow, when set, may name the operands the walk follows in the
// value's place, inside the walk's own visiting set: a conversion's operand, say, or Operands. It returns false to
// leave the value to the walk, which then follows a function's variable, or one of the package's unexported fields,
// through each value it is given, and a call of one of the package's functions, or of a function literal called in
// place, through each of its returns. An open variable (Opened), and one given a value no expression shows, may hold
// what the package does not show, which the walk trusts only when Open is set; it follows the values the package shows
// either way. Anything else is a leaf, which Leaf says it trusts or not; nil holds nothing. A cycle of values given
// each other adds no leaf.
type Walk struct {
	*Index
	Follow func(ast.Expr) ([]ast.Expr, bool)
	Leaf   func(ast.Expr) bool
	Open   bool
	memo   *memo
}

// node is a variable, a function or a literal whose values a walk decides, and which of a call's results.
type node struct {
	of     any // a *types.Var, a *types.Func or an *ast.FuncLit
	result int
}

// memo is what a walk has decided. A verdict is kept once no cycle back to a value still being decided bears on it:
// low is the least depth a cycle came back to below the value being decided.
type memo struct {
	decided  map[node]ast.Expr
	visiting map[node]int
	low      int
}

const unreached = int(^uint(0) >> 1)

// Untrusted is where x reaches a value the walk does not trust, or nil when it reaches none: a leaf Leaf does not
// trust, the expression that names an open variable (unless Open), or the one that names a variable or a call given
// a value no expression shows.
func (w *Walk) Untrusted(x ast.Expr) ast.Expr {
	if w.memo == nil {
		w.memo = &memo{decided: map[node]ast.Expr{}, visiting: map[node]int{}, low: unreached}
	}
	return w.untrusted(value{x, -1})
}

func (w *Walk) untrusted(v value) ast.Expr {
	x := ast.Unparen(v.expr)
	switch tv := w.info.Types[x]; {
	case tv.IsNil():
		return nil
	case tv.Value != nil: // a constant, whole: what it is made of, such as a conversion's operand, it no longer is
		return pick(!w.Leaf(x), x)
	}
	if w.Follow != nil {
		if operands, ok := w.Follow(x); ok {
			for _, operand := range operands {
				if at := w.untrusted(value{operand, -1}); at != nil {
					return at
				}
			}
			return nil
		}
	}
	switch x := x.(type) {
	case *ast.Ident:
		if obj, ok := w.info.ObjectOf(x).(*types.Var); ok && !obj.IsField() && obj.Pkg() == w.pkg &&
			obj.Parent() != w.pkg.Scope() {
			return w.variable(x, obj)
		}
	case *ast.SelectorExpr:
		if sel := w.info.Selections[x]; sel != nil && sel.Kind() == types.FieldVal {
			if field := sel.Obj().(*types.Var).Origin(); field.Pkg() == w.pkg {
				return w.variable(x, field)
			}
		}
	case *ast.CallExpr:
		if key := w.callee(x); key != nil {
			return w.all(x, node{key, v.result}, w.results(key, v.result))
		}
	}
	return pick(!w.Leaf(x), x)
}

// variable is where v, which x names, reaches an untrusted value, or nil.
func (w *Walk) variable(x ast.Expr, v *types.Var) ast.Expr {
	if !w.Open && w.Opened(v) {
		return x
	}
	return w.all(x, node{v, -1}, w.values[v])
}

// callee is the function literal call calls in place, or the package's function it calls, by its origin, or nil.
func (w *Walk) callee(call *ast.CallExpr) any {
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

// results are what key's returns give as its result'th result, or as every one for result < 0.
func (w *Walk) results(key any, result int) []value {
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

// all is where one of values, all that key is given or returns, is untrusted, or nil; x is where a value no
// expression shows is. One being decided counts as trusted: a cycle adds no leaf.
func (w *Walk) all(x ast.Expr, key node, values []value) ast.Expr {
	m := w.memo
	if at, ok := m.decided[key]; ok {
		return at
	}
	if depth, ok := m.visiting[key]; ok {
		m.low = min(m.low, depth)
		return nil
	}
	depth, outer := len(m.visiting), m.low
	m.visiting[key], m.low = depth, unreached
	var at ast.Expr
	for _, v := range values {
		if v.expr == nil { // a value no expression shows, which an Open walk trusts as it does an open variable's
			at = pick(!w.Open, x)
		} else {
			at = w.untrusted(v)
		}
		if at != nil {
			break
		}
	}
	delete(m.visiting, key)
	if at != nil || m.low >= depth { // no cycle back to a value below this one bears on it
		m.decided[key], m.low = at, unreached
	}
	m.low = min(m.low, outer)
	return at
}

func pick(untrusted bool, x ast.Expr) ast.Expr {
	if untrusted {
		return x
	}
	return nil
}
