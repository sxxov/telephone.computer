package sensitive

import (
	"go/types"
	"slices"

	"telephone.computer/tools/internal/scope"
)

// findAnswerTypes follows the non-error results of the answer calls to the structs they hold.
func (f *flow) findAnswerTypes() map[types.Type]bool {
	found, seen := map[types.Type]bool{}, map[types.Type]bool{}
	var visit func(types.Type)
	visit = func(t types.Type) {
		t = types.Unalias(t)
		if seen[t] {
			return
		}
		seen[t] = true
		switch u := t.Underlying().(type) {
		case *types.Struct:
			found[t] = true
			for field := range u.Fields() {
				visit(field.Type())
			}
		case *types.Array:
			visit(u.Elem())
		case *types.Slice:
			visit(u.Elem())
		case *types.Map:
			visit(u.Elem())
		case *types.Pointer:
			visit(u.Elem())
		}
	}
	for fn := range f.known.ListDeclarations() {
		if slices.Contains(scope.Answers, fn.FullName()) {
			for result := range fn.Signature().Results().Variables() {
				if t := result.Type(); !f.holdsError(t) {
					visit(t)
				}
			}
		}
	}
	return found
}

// isAnswerSelection reports whether the selected field belongs to an answer struct or is itself an answer struct.
func (f *flow) isAnswerSelection(sel *types.Selection) bool {
	recv := sel.Recv()
	if p, ok := recv.Underlying().(*types.Pointer); ok {
		recv = p.Elem()
	}
	return f.answerTypes[types.Unalias(recv)] || f.answerTypes[types.Unalias(sel.Obj().Type())]
}
