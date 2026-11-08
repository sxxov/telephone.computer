package logging

import (
	"go/ast"
	"go/types"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/slots"
)

// What a decoder or a scanner writes: it fills what it is given as an interface with what it reads, so that
// json.Unmarshal(b, &name) makes a logging.Name of a value, as json.Unmarshal(b, &spec) does a connect.Spec, and
// json.Unmarshal(b, &rec) a record whose message is no constant. Reflection writes only exported fields.

// owned are the types whose values are the code's own: what the log keeps as a Name, a procedure or a message.
var owned = map[string]bool{loggingPath + ".Name": true, scope.Connect + ".Spec": true, slogPath + ".Record": true}

// checkConverted reports node when it is converted to an interface, explicitly or not, through which a callee may
// write one of the owned types (converted).
func (c *checker) checkConverted(node ast.Node, stack []ast.Node) {
	for _, place := range converted(c.pass.TypesInfo, node, stack) {
		if held := c.writable(place.From); held != nil {
			c.pass.Reportf(node.Pos(), "converts %s, which holds a %s, to %s: a decoder or a scanner given it writes "+
				"what it reads there, and a Name, a Spec and a record are the code's own", short(place.From), short(held),
				short(place.To))
		}
	}
}

// converted are the conversions of node, an expression whose parent is the innermost node of stack, to a place that
// takes a value of any type (anyValue): given to a place of an interface type (tools/internal/slots), or a
// conversion's operand.
func converted(info *types.Info, node ast.Node, stack []ast.Node) []slots.Slot {
	expr, ok := node.(ast.Expr)
	if !ok || len(stack) == 0 {
		return nil
	}
	places, _ := slots.Of(info, expr, stack)
	if call, ok := stack[len(stack)-1].(*ast.CallExpr); ok && call.Fun != expr && info.Types[call.Fun].IsType() {
		places = []slots.Slot{{From: info.TypeOf(expr), To: info.TypeOf(call.Fun)}}
	}
	var conversions []slots.Slot
	for _, place := range places {
		if place.From != nil && place.To != nil && anyValue(place.To) {
			conversions = append(conversions, place)
		}
	}
	return conversions
}

// anyValue reports whether a place of type t takes a value of any type, which a callee may hand a decoder: an
// interface, or a type parameter constrained only by methods, as by any. One constrained by types, such as maps.Clone's
// ~map[K]V, takes the shape it names.
func anyValue(t types.Type) bool {
	if param, ok := t.(*types.TypeParam); ok {
		face, _ := param.Constraint().Underlying().(*types.Interface)
		return face != nil && face.IsMethodSet()
	}
	return types.IsInterface(t)
}

// short writes t with each package by its name, as code here does.
func short(t types.Type) string {
	return types.TypeString(t, func(p *types.Package) string { return p.Name() })
}

// writable is the owned type a callee may write through a value of type t, or nil: t is a pointer, a map or a slice
// whose elements are or hold one (tools/internal/holds, through the fields reflection reaches), or a type parameter
// one of whose constraint's terms is.
func (c *checker) writable(t types.Type) types.Type {
	if param, ok := t.(*types.TypeParam); ok {
		for _, term := range terms(param.Constraint()) {
			if held := c.writable(term); held != nil {
				return held
			}
		}
		return nil
	}
	switch t.Underlying().(type) {
	case *types.Pointer, *types.Map, *types.Slice:
		for _, elem := range scope.Elements(t) {
			if held := c.held.In(elem); held != nil {
				return held
			}
		}
	}
	return nil
}

// terms are the types of the terms of a constraint's type set: each union's, through the interfaces it embeds, or
// the one type a constraint that is no interface names; none for one of methods only.
func terms(constraint types.Type) []types.Type {
	face, ok := constraint.Underlying().(*types.Interface)
	if !ok {
		return []types.Type{constraint}
	}
	var all []types.Type
	for embedded := range face.EmbeddedTypes() {
		if union, ok := embedded.(*types.Union); ok {
			for term := range union.Terms() {
				all = append(all, terms(term.Type())...)
			}
			continue
		}
		all = append(all, terms(embedded)...)
	}
	return all
}

// isOwned reports whether t is one of the owned types.
func isOwned(t types.Type) bool {
	named, ok := types.Unalias(t).(*types.Named)
	return ok && owned[names.Full(named.Obj())]
}

// isName reports whether t is logging.Name, by any alias.
func isName(t types.Type) bool {
	named, ok := types.Unalias(t).(*types.Named)
	return ok && names.Full(named.Obj()) == loggingPath+".Name"
}

// checkGenerated reports each type a generated file names, of another package's, that is or holds a logging.Name
// (tools/internal/holds, through the fields reflection reaches), by any alias: its generator, such as sqlc with a
// column overridden to one, fills what it types with what it reads. The file's own types hold one only through
// another's, which is reported where it is named.
func (c *checker) checkGenerated(file *ast.File) {
	ast.Inspect(file, func(node ast.Node) bool {
		if id, ok := node.(*ast.Ident); ok {
			name, ok := c.pass.TypesInfo.Uses[id].(*types.TypeName)
			if ok && name.Pkg() != c.pass.Pkg && c.named.In(name.Type()) != nil {
				c.pass.Reportf(id.Pos(), "a generated file types a value as logging.Name, which its generator fills with "+
					"what it reads: type it as a string, and log a constant Name the code chooses by it")
			}
		}
		return true
	})
}
