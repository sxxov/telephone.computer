package sensitive

import (
	"go/ast"
	"go/types"

	"telephone.computer/tools/internal/descriptors"
	"telephone.computer/tools/internal/privacy"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// revealWalk follows one kind of value back over its inputs. whole visits what a struct was given as a whole.
// decided holds each judgment, deciding detects recursive judgments, and round records the last settling round.
type revealWalk struct {
	*flow
	kind        mark
	walk, whole *given.Walk
	decided     map[heldKey]mark
	byField     map[*types.Var]mark
	wholeField  map[*types.Var]mark
	deciding    map[heldKey]bool
	round       map[heldKey]int
	rounds      int
	grew        bool
}

func (f *flow) makeRevealWalk(kind mark) *revealWalk {
	return &revealWalk{
		flow: f, kind: kind,
		walk:    &given.Walk{Index: f.known, Follow: f.followThrough, FollowWriterInputs: true},
		whole:   &given.Walk{Index: f.known, Follow: f.followWhole, FollowWriterInputs: true},
		decided: map[heldKey]mark{}, deciding: map[heldKey]bool{}, round: map[heldKey]int{},
		byField: map[*types.Var]mark{}, wholeField: map[*types.Var]mark{},
	}
}

// judgeWalked reports whether x holds this walk's kind, by what the package gives its values (given.Walk), each leaf
// by judgeLeaf.
func (f *revealWalk) judgeWalked(x ast.Expr) mark { return f.judgeHolding(x, false) }

// judgeHolding returns what x holds, or whole, what it was given whole: a struct's literal gives its fields what they
// hold, which a read of one judges by field (judgeLeaf), and nothing to the struct whole.
func (f *revealWalk) judgeHolding(x ast.Expr, whole bool) mark {
	info := f.pass.TypesInfo
	t, tv := info.TypeOf(x), info.Types[x]
	if t == nil || tv.Value != nil || tv.IsNil() || tv.IsType() || names.IsBoolean(t) {
		return 0
	}
	switch t.Underlying().(type) {
	case *types.Tuple, *types.Signature: // each result its own; a method value what its receiver holds
	default:
		if !names.IsNumber(t) && !holdsText(t, map[types.Type]bool{}) { // it holds nothing a decoder wrote
			return 0
		}
	}
	walk := f.walk
	if whole {
		walk = f.whole
	}
	return f.decideOnce(heldKey{x, whole}, func() (m mark) {
		walk.VisitLeaves(x, func(leaf ast.Expr, result int, hidden bool) { m |= f.judgeLeaf(leaf, result, hidden, whole) })
		if !whole && !names.IsNumber(t) && !isLiteral(x) {
			m |= f.markType(t)
		}
		return m
	})
}

// heldKey is what judgeHolding decides: a value, or what it was given whole; a field's values; or what a type's fields
// hold.
type heldKey struct {
	of    any
	whole bool
}

// decideOnce returns what decide finds for key, once each settling round: a key being decided gives what it was decided
// to hold so far where it is reached again, and grew says a round decided a key to hold more than before, so that
// settleFieldMarks decides again until none does. What it decides only grows.
func (f *revealWalk) decideOnce(key heldKey, decide func() mark) mark {
	if f.deciding[key] || f.round[key] == f.rounds {
		return f.decided[key]
	}
	f.deciding[key] = true
	m := decide() | f.decided[key]
	delete(f.deciding, key)
	if m != f.decided[key] {
		f.decided[key] = m
		f.grew = true
	}
	f.round[key] = f.rounds
	return m
}

// followWhole names what the whole walk follows x through: followThrough's, but a struct's literal gives nothing whole.
func (f *flow) followWhole(x ast.Expr) ([]ast.Expr, bool) {
	if lit, ok := x.(*ast.CompositeLit); ok {
		t := f.pass.TypesInfo.TypeOf(lit).Underlying()
		if ptr, isPtr := t.(*types.Pointer); isPtr {
			t = ptr.Elem().Underlying()
		}
		if _, isStruct := t.(*types.Struct); isStruct {
			return nil, true
		}
	}
	return f.followThrough(x)
}

// followThrough names what the walk follows x through.
func (f *flow) followThrough(x ast.Expr) ([]ast.Expr, bool) {
	info := f.pass.TypesInfo
	t := info.TypeOf(x)
	if t == nil || info.Types[x].IsType() || names.IsBoolean(t) {
		return nil, true
	}
	switch x := x.(type) {
	case *ast.Ident: // a consumer's parameter holds what its callers hand it to consume, which is judged there
		if v, ok := info.ObjectOf(x).(*types.Var); ok {
			if p, isParam := f.params[v]; isParam && (f.isEncoder(p.fn) || f.isSender(p.fn)) {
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
		if b, ok := info.Uses[names.FindIdent(x.Fun)].(*types.Builtin); ok {
			if b.Name() == "append" || b.Name() == "min" || b.Name() == "max" {
				return x.Args, true
			}
			return nil, true
		}
		if fn := typeutil.StaticCallee(info, x); f.readRevealMark(fn) != 0 || f.isEncoder(fn) || f.isSender(fn) {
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

// judgeLeaf returns what a leaf holds.
func (f *revealWalk) judgeLeaf(x ast.Expr, result int, hidden, whole bool) mark {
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
				if !names.IsNumber(info.TypeOf(x)) { // a number holds only what was written to it
					m |= f.judgeHolding(x.X, true)
				}
			} else if !names.IsNumber(info.TypeOf(x)) {
				m |= f.judgeWalked(x.X) &^ f.markType(info.TypeOf(x.X)) // what its type holds anyway is not followed
				if f.kind == revealed && f.isForeign(x.X) {
					m |= revealed
				}
				if f.kind == answered && names.FormatFull(field) == answerBody {
					m |= answered
				}
			}
		}
	case *ast.CallExpr:
		if source := f.readRevealMark(typeutil.StaticCallee(info, x)); source != 0 {
			return source & f.kind
		}
		if tuple, ok := info.TypeOf(x).(*types.Tuple); ok && result < 0 {
			for i := range tuple.Len() {
				m |= f.judgeCall(x, i)
			}
		} else {
			m |= f.judgeCall(x, max(result, 0))
		}
		t := info.TypeOf(x)
		if result >= 0 {
			t = findResultType(info, x, result)
		}
		if t != nil && !names.IsNumber(t) && !names.IsBoolean(t) {
			m |= f.markType(t)
		}
		return m
	}
	if t := info.TypeOf(x); t != nil && !names.IsNumber(t) && !names.IsBoolean(t) && !isLiteral(x) {
		m |= f.markType(t)
	}
	return m
}

// judgeCall returns what call's i'th result holds, after judgeLeaf has handled Reveal calls.
func (f *revealWalk) judgeCall(call *ast.CallExpr, i int) mark {
	info := f.pass.TypesInfo
	t := findResultType(info, call, i)
	if t == nil || names.IsBoolean(t) {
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
		m := f.judgeWalked(sel.X)
		if f.kind == revealed && (f.isForeign(sel.X) || f.answer != nil && f.answer.judgeWalked(sel.X) != 0) {
			m |= revealed
		}
		return m
	case fn == nil:
		var m mark
		for _, callee := range f.known.ListFollowedRuns(call) {
			m |= f.judgeReturned(callee, i)
		}
		return m
	case isBinaryMarshal(fn):
		if i == 0 {
			return f.readMarshaled(call)
		}
		return 0
	case f.isSender(fn):
		return 0
	case f.isEncoder(fn):
		if f.kind == revealed && f.content && !f.holdsError(t) {
			return revealed
		}
		return 0
	case fn.Pkg() == f.pass.Pkg:
		if decl := f.known.FindDeclaration(fn); decl != nil {
			return f.judgeReturned(decl, i)
		}
		return 0
	case f.holdsError(t) && fn.Pkg().Path() != "errors", !given.RunsPure(fn) && !f.consumes(call):
		return 0
	case names.IsNumber(t):
		var m mark
		for _, arg := range call.Args {
			if names.IsNumber(info.TypeOf(arg)) {
				m |= f.judgeWalked(arg)
			}
		}
		return m
	}
	var m mark
	for _, arg := range call.Args {
		m |= f.judgeWalked(arg)
	}
	if sel != nil {
		if s := info.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			m |= f.judgeWalked(sel.X)
		}
	}
	callees, _ := f.known.ListRunArgs(call)
	for _, callee := range callees {
		for i := range f.countResults(callee) {
			m |= f.judgeReturned(callee, i)
		}
	}
	return m
}

// judgeResult returns what x's i'th result holds: a call's, or a comma-ok expression's value (a map's element, a type
// assertion's, a receive's), as judgeWalked is for a value.
func (f *revealWalk) judgeResult(x ast.Expr, i int) mark {
	info := f.pass.TypesInfo
	tuple, isTuple := info.TypeOf(x).(*types.Tuple)
	switch {
	case !isTuple && i == 0:
		return f.judgeWalked(x)
	case !isTuple, i >= tuple.Len():
		return 0
	}
	t := tuple.At(i).Type()
	if names.IsBoolean(t) || !names.IsNumber(t) && !holdsText(t, map[types.Type]bool{}) {
		return 0
	}
	var m mark
	f.walk.VisitResultLeaves(x, i, func(leaf ast.Expr, result int, hidden bool) { m |= f.judgeLeaf(leaf, result, hidden, false) })
	if !names.IsNumber(t) {
		m |= f.markType(t)
	}
	return m
}

// judgeReturned returns what a function declaration's or literal's i'th result holds, by what its returns give it (a
// call the walk does not follow: one it reaches as a leaf, or one another package's call runs).
func (f *revealWalk) judgeReturned(callee ast.Node, i int) mark {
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
	if results == nil || i >= results.Len() || names.IsBoolean(results.At(i).Type()) {
		return 0
	}
	return f.decideOnce(heldKey{returnOf{callee, i}, false}, func() (m mark) {
		f.walk.VisitReturnLeaves(callee, i, func(leaf ast.Expr, result int, hidden bool) {
			m |= f.judgeLeaf(leaf, result, hidden, false)
		})
		if t := results.At(i).Type(); !names.IsNumber(t) {
			m |= f.markType(t)
		}
		return m
	})
}

// returnOf is a function's i'th result, which judgeReturned decides.
type returnOf struct {
	callee ast.Node
	i      int
}

// readField returns what the walk finds the package gives field, or whole, what it gives it whole, each leaf judged by
// what the fields settled so far hold (settleFieldMarks).
func (f *revealWalk) readField(field *types.Var, whole bool) mark {
	walk := f.walk
	if whole {
		walk = f.whole
	}
	var m mark
	walk.VisitVarLeaves(field, func(leaf ast.Expr, result int, hidden bool) { m |= f.judgeLeaf(leaf, result, hidden, whole) })
	return m
}

// markType returns what any value of type t holds. An http.Response holds what its Body does, which is where an
// OpenAI answer is read from.
func (f *revealWalk) markType(t types.Type) mark {
	m := f.decideOnce(heldKey{t, false}, func() mark { return f.markTypeFields(t, map[types.Type]bool{}) })
	if f.kind == answered && formatTypeName(t)+".Body" == answerBody {
		m |= answered
	}
	return m
}

// markTypeFields returns what the package's struct fields that t holds hold (byField). A tuple, a call's results,
// holds what each result does.
func (f *revealWalk) markTypeFields(t types.Type, seen map[types.Type]bool) mark {
	var m mark
	if tuple, ok := t.(*types.Tuple); ok {
		for v := range tuple.Variables() {
			m |= f.markTypeFields(v.Type(), seen)
		}
		return m
	}
	for _, held := range scope.ListElements(t) {
		if seen[held] {
			continue
		}
		seen[held] = true
		switch u := held.(type) {
		case *types.Named:
			m |= f.markTypeFields(u.Underlying(), seen)
		case *types.Struct:
			for field := range u.Fields() {
				m |= f.byField[field.Origin()]
				m |= f.markTypeFields(field.Type(), seen)
			}
		}
	}
	return m
}

// settleFieldMarks decides what each of the package's struct fields holds (byField), which markType and judgeLeaf
// read: what the package gives it, and what a decoder writes into a value that holds it (given.FindCallDestination)
// where it may hold text; and what it is given whole (wholeField); and every value of the package's files
// (decideOnce), until none holds more.
func (f *revealWalk) settleFieldMarks() {
	info := f.pass.TypesInfo
	var fields []*types.Var
	for _, obj := range info.Defs {
		if v, ok := obj.(*types.Var); ok && v.IsField() && v.Pkg() == f.pass.Pkg {
			fields = append(fields, v.Origin())
		}
	}
	var into []*ast.CallExpr
	for _, file := range f.known.Files() {
		ast.Inspect(file, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok {
				if i, ok := given.FindCallDestination(info, call); ok && i < len(call.Args) {
					into = append(into, call)
				}
			}
			return true
		})
	}
	for changed := true; changed; {
		f.rounds++
		f.grew = false
		for _, file := range f.known.Files() {
			ast.Inspect(file, func(node ast.Node) bool {
				if x, ok := node.(ast.Expr); ok {
					f.judgeWalked(x)
				}
				return true
			})
		}
		changed = f.grew
		held, whole := map[*types.Var]mark{}, map[*types.Var]mark{}
		for _, v := range fields {
			held[v] |= f.readField(v, false)
			whole[v] |= f.readField(v, true)
		}
		for _, call := range into {
			i, _ := given.FindCallDestination(info, call)
			if t := info.TypeOf(call.Args[i]); holdsText(t, map[types.Type]bool{}) {
				f.fillField(t, f.readHanded(call, i), held, map[types.Type]bool{})
			}
		}
		for v, m := range held {
			if f.byField[v]|m != f.byField[v] {
				f.byField[v] |= m
				changed = true
			}
		}
		for v, m := range whole {
			if f.wholeField[v]|m != f.wholeField[v] {
				f.wholeField[v] |= m
				changed = true
			}
		}
	}
}

// readHanded returns what a call's arguments but the one at skip, and its receiver, hold.
func (f *revealWalk) readHanded(call *ast.CallExpr, skip int) mark {
	var m mark
	for i, arg := range call.Args {
		if i != skip {
			m |= f.judgeWalked(arg)
		}
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
		if s := f.pass.TypesInfo.Selections[sel]; s != nil && s.Kind() == types.MethodVal {
			m |= f.judgeWalked(sel.X)
		}
	}
	return m
}

// fillField gives m to the package's struct fields that a value of type t holds and that may hold text: in what
// scope.ListElements finds of t, through named types.
func (f *revealWalk) fillField(t types.Type, m mark, held map[*types.Var]mark, seen map[types.Type]bool) {
	if m == 0 {
		return
	}
	for _, in := range scope.ListElements(t) {
		if seen[in] {
			continue
		}
		seen[in] = true
		switch u := in.(type) {
		case *types.Named:
			f.fillField(u.Underlying(), m, held, seen)
		case *types.Struct:
			for field := range u.Fields() {
				if field.Pkg() == f.pass.Pkg && holdsText(field.Type(), map[types.Type]bool{}) {
					held[field.Origin()] |= m
				}
				f.fillField(field.Type(), m, held, seen)
			}
		}
	}
}

// readMarshaled returns what a binary writer puts in its byte result. Any may carry a message of any sensitivity.
func (f *revealWalk) readMarshaled(call *ast.CallExpr) mark {
	message := call.Args[len(call.Args)-1]
	t := f.pass.TypesInfo.TypeOf(message)
	if tuple, ok := t.(*types.Tuple); ok {
		t = tuple.At(tuple.Len() - 1).Type()
	}
	var m mark
	if f.kind == revealed || f.kind == revealedSecret {
		if descriptors.IsOpaque(t) || formatTypeName(t) == "google.golang.org/protobuf/types/known/anypb.Any" {
			m = f.kind
		} else if md := descriptors.FindDescriptor(names.FindNamed(t)); md != nil {
			classify := privacy.IsContent
			if f.kind == revealedSecret {
				classify = privacy.IsSecret
			}
			if privacy.Find(md, classify) != nil {
				m = f.kind
			}
		}
	}
	for _, arg := range call.Args {
		m |= f.judgeWalked(arg)
	}
	return m
}
