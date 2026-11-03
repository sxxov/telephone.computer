// Package mappers counts hand mappers between generated types: a hand-written function that takes one generated type
// and returns a different one. The schema should make the two one type, or generate the mapping.
package mappers

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each function or method whose parameters and results hold two different generated types.
var Analyzer = &analysis.Analyzer{
	Name: "mappers",
	Doc:  "counts hand-written functions that map one generated type to another",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) || scope.Generated(pass.Pkg.Path()) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if ast.IsGenerated(file) {
			continue
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok {
				continue
			}
			sig, ok := pass.TypesInfo.Defs[fn.Name].Type().(*types.Signature)
			if !ok {
				continue
			}
			in, out := generated(sig.Params()), generated(sig.Results())
			if sig.Recv() != nil {
				in = append(in, generated(types.NewTuple(sig.Recv()))...)
			}
			if mapsBetween(in, out) {
				pass.Reportf(fn.Name.Pos(), "%s maps between generated types by hand", fn.Name.Name)
			}
		}
	}
	return nil, nil
}

func mapsBetween(in, out []*types.TypeName) bool {
	for _, from := range in {
		for _, to := range out {
			if from != to {
				return true
			}
		}
	}
	return false
}

// generated returns the generated named types a tuple holds, through pointers, slices, arrays and maps.
func generated(tuple *types.Tuple) []*types.TypeName {
	var names []*types.TypeName
	for i := range tuple.Len() {
		if name := named(tuple.At(i).Type()); name != nil {
			names = append(names, name)
		}
	}
	return names
}

func named(typ types.Type) *types.TypeName {
	switch typ := types.Unalias(typ).(type) {
	case *types.Pointer:
		return named(typ.Elem())
	case *types.Slice:
		return named(typ.Elem())
	case *types.Array:
		return named(typ.Elem())
	case *types.Map:
		return named(typ.Elem())
	case *types.Named:
		if obj := typ.Obj(); obj.Pkg() != nil && scope.Generated(obj.Pkg().Path()) {
			return obj
		}
	}
	return nil
}
