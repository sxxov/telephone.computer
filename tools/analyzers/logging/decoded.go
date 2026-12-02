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

// checkDecodedConversion reports node when it is converted to an interface, explicitly or not, through which a callee
// may write one of the owned types (slots.ListConverted).
func (c *checker) checkDecodedConversion(node ast.Node, stack []ast.Node) {
	for _, place := range slots.ListConverted(c.pass.TypesInfo, node, stack) {
		if held := c.findWritable(place.From); held != nil {
			c.pass.Reportf(node.Pos(), "converts %s, which holds a %s, to %s: a decoder or a scanner given it writes "+
				"what it reads there, and a Name, a Spec and a record are the code's own", formatShort(place.From), formatShort(held),
				formatShort(place.To))
		}
	}
}

// findWritable returns the owned type a callee may write through a value of type t, or nil: t is a pointer, a map or a
// slice whose elements are or hold one (tools/internal/holds, through the fields reflection reaches), or a type
// parameter one of whose constraint's terms is.
func (c *checker) findWritable(t types.Type) types.Type {
	if param, ok := t.(*types.TypeParam); ok {
		for _, term := range names.ListTerms(param.Constraint()) {
			if held := c.findWritable(term); held != nil {
				return held
			}
		}
		return nil
	}
	switch t.Underlying().(type) {
	case *types.Pointer, *types.Map, *types.Slice:
		for _, elem := range scope.ListElements(t) {
			if held := c.held.Find(elem); held != nil {
				return held
			}
		}
	}
	return nil
}

// checkDecodedGenerated reports each type a generated file names, of another package's, that is or holds a logging.Name
// (tools/internal/holds, through the fields reflection reaches), by any alias: its generator, such as sqlc with a
// column overridden to one, fills what it types with what it reads. The file's own types hold one only through
// another's, which is reported where it is named.
func (c *checker) checkDecodedGenerated(file *ast.File) {
	ast.Inspect(file, func(node ast.Node) bool {
		if id, ok := node.(*ast.Ident); ok {
			name, ok := c.pass.TypesInfo.Uses[id].(*types.TypeName)
			if ok && name.Pkg() != c.pass.Pkg && c.named.Find(name.Type()) != nil {
				c.pass.Reportf(id.Pos(), "a generated file types a value as logging.Name, which its generator fills with "+
					"what it reads: type it as a string, and log a constant Name the code chooses by it")
			}
		}
		return true
	})
}
