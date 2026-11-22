package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// revealWalk follows one kind of value back over its inputs. whole visits what a struct was given as a whole.
// decided holds each judgment, deciding_ detects recursive judgments, and round records the last settling round.
type revealWalk struct {
	*flow
	kind        mark
	walk, whole *given.Walk
	decided     map[heldKey]mark
	byField     map[*types.Var]mark
	wholeField  map[*types.Var]mark
	deciding_   map[heldKey]bool
	round       map[heldKey]int
	rounds      int
	grew        bool
}

func (f *flow) newRevealWalk(kind mark) *revealWalk {
	return &revealWalk{
		flow: f, kind: kind,
		walk:    &given.Walk{Index: f.known, Follow: f.through, FollowWriterInputs: true},
		whole:   &given.Walk{Index: f.known, Follow: f.throughWhole, FollowWriterInputs: true},
		decided: map[heldKey]mark{}, deciding_: map[heldKey]bool{}, round: map[heldKey]int{},
		byField: map[*types.Var]mark{}, wholeField: map[*types.Var]mark{},
	}
}

// settleWalks prepares each provenance walk. Settle answers first so raw error text can consult them.
func (f *flow) settleWalks() {
	if f.content {
		f.answer = f.newRevealWalk(answered)
		f.walks = append(f.walks, f.answer)
	}
	f.walks = append(f.walks, f.newRevealWalk(revealed), f.newRevealWalk(revealedSecret))
	if scope.Under(f.pass.Pkg.Path(), scope.IdentifierReaders...) {
		f.walks = append(f.walks, f.newRevealWalk(revealedIdentifier))
	}
	for _, walk := range f.walks {
		walk.settle()
	}
}

func (f *flow) walked(x ast.Expr) (m mark) {
	for _, walk := range f.walks {
		m |= walk.walked(x)
	}
	return m
}

func (f *flow) result(x ast.Expr, i int) (m mark) {
	for _, walk := range f.walks {
		m |= walk.result(x, i)
	}
	return m
}

// walked is whether x holds this walk's kind, by what the package gives its values (given.Walk), each leaf judged.
func (f *revealWalk) walked(x ast.Expr) mark { return f.holding(x, false) }

// holding is what x holds, or whole, what it was given whole: a struct's literal gives its fields what they hold, which
// a read of one judges by field (judged), and nothing to the struct whole.
func (f *revealWalk) holding(x ast.Expr, whole bool) mark {
	info := f.pass.TypesInfo
	t, tv := info.TypeOf(x), info.Types[x]
	if t == nil || tv.Value != nil || tv.IsNil() || tv.IsType() || names.Boolean(t) {
		return 0
	}
	switch t.Underlying().(type) {
	case *types.Tuple, *types.Signature: // each result its own; a method value what its receiver holds
	default:
		if !names.Number(t) && !text(t, map[types.Type]bool{}) { // it holds nothing a decoder wrote
			return 0
		}
	}
	walk := f.walk
	if whole {
		walk = f.whole
	}
	return f.deciding(heldKey{x, whole}, func() (m mark) {
		walk.Leaves(x, func(leaf ast.Expr, result int, hidden bool) { m |= f.judged(leaf, result, hidden, whole) })
		if !whole && !names.Number(t) && !literal(x) {
			m |= f.typed(t)
		}
		return m
	})
}

// heldKey is what holding decides: a value, or what it was given whole; a field's values; or what a type's fields hold.
type heldKey struct {
	of    any
	whole bool
}

// deciding is what decide finds for key, once each settling round: a key being decided gives what it was decided to
// hold so far where it is reached again, and grew says a round decided a key to hold more than before, so that settle
// decides again until none does. What it decides only grows.
func (f *revealWalk) deciding(key heldKey, decide func() mark) mark {
	if f.deciding_[key] || f.round[key] == f.rounds {
		return f.decided[key]
	}
	f.deciding_[key] = true
	m := decide() | f.decided[key]
	delete(f.deciding_, key)
	if m != f.decided[key] {
		f.decided[key] = m
		f.grew = true
	}
	f.round[key] = f.rounds
	return m
}

// throughWhole names what the whole walk follows x through: through's, but a struct's literal gives nothing whole.
func (f *flow) throughWhole(x ast.Expr) ([]ast.Expr, bool) {
	if lit, ok := x.(*ast.CompositeLit); ok {
		t := f.pass.TypesInfo.TypeOf(lit).Underlying()
		if ptr, isPtr := t.(*types.Pointer); isPtr {
			t = ptr.Elem().Underlying()
		}
		if _, isStruct := t.(*types.Struct); isStruct {
			return nil, true
		}
	}
	return f.through(x)
}

// through names what the walk follows x through.
func (f *flow) through(x ast.Expr) ([]ast.Expr, bool) {
	info := f.pass.TypesInfo
	t := info.TypeOf(x)
	if t == nil || info.Types[x].IsType() || names.Boolean(t) {
		return nil, true
	}
	switch x := x.(type) {
	case *ast.Ident: // a consumer's parameter holds what its callers hand it to consume, which is judged there
		if v, ok := info.ObjectOf(x).(*types.Var); ok {
			if p, isParam := f.params[v]; isParam && (f.encoder(p.fn) || f.sender(p.fn)) {
				return nil, true
			}
		}
	case *ast.SelectorExpr:
		sel, ok := info.Selections[x]
		switch {
		case !ok:
			return nil, true
		case sel.Kind() != types.FieldVal:
			return []ast.Expr{x.X}, true
		case sel.Obj().Pkg() == f.pass.Pkg: // judged by field, and by what its struct was given whole
			return []ast.Expr{x}, true
		}
		return nil, false
	case *ast.CallExpr:
		if info.Types[x.Fun].IsType() {
			return x.Args[:1], true
		}
		if b, ok := info.Uses[names.Ident(x.Fun)].(*types.Builtin); ok {
			if b.Name() == "append" || b.Name() == "min" || b.Name() == "max" {
				return x.Args, true
			}
			return nil, true
		}
		if fn := typeutil.StaticCallee(info, x); f.reveal(fn) != 0 || f.encoder(fn) || f.sender(fn) {
			return []ast.Expr{x}, true
		}
		return nil, false
	case *ast.BinaryExpr:
		return []ast.Expr{x.X, x.Y}, true
	case *ast.UnaryExpr:
		return []ast.Expr{x.X}, true
	case *ast.StarExpr:
		return []ast.Expr{x.X}, true
	case *ast.IndexExpr:
		return []ast.Expr{x.X}, true
	case *ast.SliceExpr:
		return []ast.Expr{x.X}, true
	case *ast.TypeAssertExpr:
		return []ast.Expr{x.X}, true
	case *ast.CompositeLit:
		var all []ast.Expr
		for _, elt := range x.Elts {
			if kv, ok := elt.(*ast.KeyValueExpr); ok {
				all = append(all, kv.Key)
				elt = kv.Value
			}
			all = append(all, elt)
		}
		return all, true
	case *ast.FuncLit:
		return nil, true
	}
	return nil, false
}

// judged is what a leaf holds.
func (f *revealWalk) judged(x ast.Expr, result int, hidden, whole bool) mark {
	info := f.pass.TypesInfo
	var m mark
	switch x := x.(type) {
	case *ast.SelectorExpr:
		if sel := info.Selections[x]; sel != nil && sel.Kind() == types.FieldVal {
			field := sel.Obj().(*types.Var)
			if field.Pkg() == f.pass.Pkg {
				if whole {
					m |= f.wholeField[field.Origin()]
				} else {
					m |= f.byField[field.Origin()]
				}
				if !names.Number(info.TypeOf(x)) { // a number holds only what was written to it
					m |= f.holding(x.X, true)
				}
			} else if !names.Number(info.TypeOf(x)) {
				m |= f.walked(x.X) &^ f.typed(info.TypeOf(x.X)) // what its type holds anyway is not followed
				if f.kind == revealed && f.foreign(x.X) {
					m |= revealed
				}
				if f.kind == answered && names.Full(field) == answerBody {
					m |= answered
				}
			}
		}
	case *ast.CallExpr:
		if source := f.reveal(typeutil.StaticCallee(info, x)); source != 0 {
			return source & f.kind
		}
		if tuple, ok := info.TypeOf(x).(*types.Tuple); ok && result < 0 {
			for i := range tuple.Len() {
				m |= f.called(x, i)
			}
		} else {
			m |= f.called(x, max(result, 0))
		}
		t := info.TypeOf(x)
		if result >= 0 {
			t = resultType(info, x, result)
		}
		if t != nil && !names.Number(t) && !names.Boolean(t) {
			m |= f.typed(t)
		}
		return m
	}
	if t := info.TypeOf(x); t != nil && !names.Number(t) && !names.Boolean(t) && !literal(x) {
		m |= f.typed(t)
	}
	return m
}

// called is what call's i'th result holds, after judged has handled Reveal calls.
func (f *revealWalk) called(call *ast.CallExpr, i int) mark {
	info := f.pass.TypesInfo
	t := resultType(info, call, i)
	if t == nil || names.Boolean(t) {
		return 0
	}
	fn := typeutil.StaticCallee(info, call)
	sel, _ := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	switch {
	case sel != nil && sel.Sel.Name == "Error" && len(call.Args) == 0 && (fn == nil || fn.Pkg() != f.pass.Pkg) &&
		info.Selections[sel] != nil:
		if f.kind == answered {
			return 0
		}
		m := f.walked(sel.X)
		if f.kind == revealed && (f.foreign(sel.X) || f.answer != nil && f.answer.walked(sel.X) != 0) {
			m |= revealed
		}
		return m
	case fn == nil:
		var m mark
		for _, callee := range f.known.Followed(call) {
			m |= f.returned_(callee, i)
		}
		return m
	case binaryMarshal(fn):
		if i == 0 {
			return f.marshaled(call)
		}
		return 0
	case f.sender(fn):
		return 0
	case f.encoder(fn):
		if f.kind == revealed && f.content && !f.holdsError(t) {
			return revealed
		}
		return 0
	case fn.Pkg() == f.pass.Pkg:
		if decl := f.known.Declaration(fn); decl != nil {
			return f.returned_(decl, i)
		}
		return 0
	case f.holdsError(t) && fn.Pkg().Path() != "errors", !given.Pure(fn) && !f.consumes(call):
		return 0
	case names.Number(t):
		var m mark
		for _, arg := range call.Args {
			if names.Number(info.TypeOf(arg)) {
				m |= f.walked(arg)
			}
		}
		return m
	}
	var m mark
	for _, arg := range call.Args {
		m |= f.walked(arg)
	}
	if sel != nil {
		if s := info.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			m |= f.walked(sel.X)
		}
	}
	callees, _ := f.known.FuncArgs(call)
	for _, callee := range callees {
		for i := range f.resultsOf(callee) {
			m |= f.returned_(callee, i)
		}
	}
	return m
}

// result is what x's i'th result holds: a call's, or a comma-ok expression's value (a map's element, a type
// assertion's, a receive's), as walked is for a value.
func (f *revealWalk) result(x ast.Expr, i int) mark {
	info := f.pass.TypesInfo
	tuple, isTuple := info.TypeOf(x).(*types.Tuple)
	switch {
	case !isTuple && i == 0:
		return f.walked(x)
	case !isTuple, i >= tuple.Len():
		return 0
	}
	t := tuple.At(i).Type()
	if names.Boolean(t) || !names.Number(t) && !text(t, map[types.Type]bool{}) {
		return 0
	}
	var m mark
	f.walk.ResultLeaves(x, i, func(leaf ast.Expr, result int, hidden bool) { m |= f.judged(leaf, result, hidden, false) })
	if !names.Number(t) {
		m |= f.typed(t)
	}
	return m
}

// returned_ is what a function declaration's or literal's i'th result holds, by what its returns give it (a call the
// walk does not follow: one it reaches as a leaf, or one another package's call runs).
func (f *revealWalk) returned_(callee ast.Node, i int) mark {
	var results *types.Tuple
	switch callee := callee.(type) {
	case *ast.FuncDecl:
		results = f.pass.TypesInfo.Defs[callee.Name].(*types.Func).Signature().Results()
	case *ast.FuncLit:
		sig, ok := f.pass.TypesInfo.TypeOf(callee).(*types.Signature)
		if !ok {
			return 0
		}
		results = sig.Results()
	}
	if results == nil || i >= results.Len() || names.Boolean(results.At(i).Type()) {
		return 0
	}
	return f.deciding(heldKey{returnOf{callee, i}, false}, func() (m mark) {
		f.walk.ReturnLeaves(callee, i, func(leaf ast.Expr, result int, hidden bool) {
			m |= f.judged(leaf, result, hidden, false)
		})
		if t := results.At(i).Type(); !names.Number(t) {
			m |= f.typed(t)
		}
		return m
	})
}

// returnOf is a function's i'th result, which returned_ decides.
type returnOf struct {
	callee ast.Node
	i      int
}
