// Package mappers counts hand mappers between generated types: a hand-written function that takes one generated type
// and returns a different one, each a type that carries data. The schema should make the two one type, or generate the
// mapping. A method of a generated interface, such as a service's, is no mapper: the schema gave it its request and
// its response. Nor is composing a protobuf message from a store's rows, or rows from a message (composes).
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
			if mapsBetween(in, out) && !implementsGenerated(pass.Pkg, sig.Recv(), fn.Name.Name) {
				pass.Reportf(fn.Name.Pos(), "%s maps between generated types by hand", fn.Name.Name)
			}
		}
	}
	return nil, nil
}

// implementsGenerated reports whether recv's type implements an interface that a generated package pkg imports
// declares, and whose methods include name.
func implementsGenerated(pkg *types.Package, recv *types.Var, name string) bool {
	if recv == nil {
		return false
	}
	typ := recv.Type()
	if ptr, ok := typ.(*types.Pointer); ok {
		typ = ptr.Elem()
	}
	for _, imported := range pkg.Imports() {
		if !scope.Generated(imported.Path()) {
			continue
		}
		for _, typeName := range imported.Scope().Names() {
			iface, ok := imported.Scope().Lookup(typeName).Type().Underlying().(*types.Interface)
			if !ok || !types.Implements(types.NewPointer(typ), iface) {
				continue
			}
			for method := range iface.Methods() {
				if method.Name() == name {
					return true
				}
			}
		}
	}
	return false
}

func mapsBetween(in, out []*types.TypeName) bool {
	for _, from := range in {
		for _, to := range out {
			if from != to && !composes(from, to) {
				return true
			}
		}
	}
	return false
}

// composes reports whether a function from one type to the other composes rather than maps: a protobuf message built
// from a store's rows or params, or those from a message, the one hand-written step between rows and the API (RFC
// 8.2). Two messages, two rows, and an enum on either side still map.
func composes(from, to *types.TypeName) bool {
	return message(from) && row(to) || row(from) && message(to)
}

// message reports whether t is a protobuf message: its pointer has protoc-gen-go's ProtoReflect method.
func message(t *types.TypeName) bool {
	method := types.NewMethodSet(types.NewPointer(t.Type())).Lookup(nil, "ProtoReflect")
	if method == nil {
		return false
	}
	results := method.Type().(*types.Signature).Results()
	return results.Len() == 1 && results.At(0).Type().String() == "google.golang.org/protobuf/reflect/protoreflect.Message"
}

// row reports whether t is generated rows or params: a struct that is no protobuf message.
func row(t *types.TypeName) bool {
	_, ok := t.Type().Underlying().(*types.Struct)
	return ok && !message(t)
}

// generated returns the generated types that carry data (data) a tuple holds, through pointers, slices, arrays and
// maps.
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
		if obj := typ.Obj(); obj.Pkg() != nil && scope.Generated(obj.Pkg().Path()) && data(typ) {
			return obj
		}
	}
	return nil
}

// data reports whether a generated type carries data: a struct with an exported field, or an enum, a named integer or
// string. A handle such as sqlc's Queries carries none, so a function that reads a row through it maps nothing.
func data(typ *types.Named) bool {
	switch u := typ.Underlying().(type) {
	case *types.Struct:
		for field := range u.Fields() {
			if field.Exported() {
				return true
			}
		}
	case *types.Basic:
		return u.Info()&(types.IsInteger|types.IsString) != 0
	}
	return false
}
