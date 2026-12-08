// Package mappers counts hand mappers between generated types: a hand-written function that takes one generated type
// and returns a different one, each a type that carries data. The schema should make the two one type, or generate the
// mapping. A method of a generated interface, such as a service's, is no mapper: the schema gave it its request and
// its response. Nor is composing a protobuf message from the package's own store rows, which sqlc writes to its gen/,
// or those rows from a message (composes), in one function per message: a second function in the package that builds
// a literal of a composed message is counted. A test's own function is neither: a fixture that wraps generated values
// in a generated message builds what a case gives or expects, which no schema change should generate.
package mappers

import (
	"go/ast"
	"go/types"
	"slices"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each function or method whose parameters and results hold two different generated types, and each
// function after the first that builds a message the package composes.
var Analyzer = scope.ConfineMetric(&analysis.Analyzer{
	Name: "mappers",
	Doc:  "counts hand-written functions that map one generated type to another, or compose a message twice",
	Run:  run,
})

// builder is a function and the messages it builds literals of.
type builder struct {
	fn       *ast.FuncDecl
	messages []*types.TypeName
}

func run(pass *analysis.Pass) (any, error) {
	if scope.IsGenerated(pass.Pkg.Path()) {
		return nil, nil
	}
	rows := pass.Pkg.Path() + "/gen"
	composed := map[*types.TypeName]bool{}
	var builders []builder
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) || scope.IsTestFile(pass, file) {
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
			in, out := listGenerated(sig.Params()), listGenerated(sig.Results())
			if sig.Recv() != nil {
				in = append(in, listGenerated(types.NewTuple(sig.Recv()))...)
			}
			if mapsBetween(rows, in, out, composed) && !implementsGenerated(pass.Pkg, sig.Recv(), fn.Name.Name) {
				pass.Reportf(fn.Name.Pos(), "%s maps between generated types by hand", fn.Name.Name)
			}
			if fn.Body != nil {
				builders = append(builders, builder{fn, collectLiterals(pass, fn.Body)})
			}
		}
	}
	first := map[*types.TypeName]string{}
	for _, b := range builders {
		for _, message := range b.messages {
			if !composed[message] {
				continue
			}
			if one, ok := first[message]; ok {
				pass.Reportf(b.fn.Name.Pos(), "%s builds a %s, which %s composes: compose each message in one function",
					b.fn.Name.Name, message.Name(), one)
				continue
			}
			first[message] = b.fn.Name.Name
		}
	}
	return nil, nil
}

// collectLiterals returns the generated protobuf messages body builds a literal of, each once, in order.
func collectLiterals(pass *analysis.Pass, body *ast.BlockStmt) []*types.TypeName {
	var found []*types.TypeName
	ast.Inspect(body, func(node ast.Node) bool {
		lit, ok := node.(*ast.CompositeLit)
		if !ok {
			return true
		}
		// Through a pointer: an element of a []*T literal, its &T elided.
		if named := names.FindNamed(pass.TypesInfo.TypeOf(lit)); named != nil && named.Obj().Pkg() != nil &&
			scope.IsGenerated(named.Obj().Pkg().Path()) && isMessage(named.Obj()) && !slices.Contains(found, named.Obj()) {
			found = append(found, named.Obj())
		}
		return true
	})
	return found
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
		if !scope.IsGenerated(imported.Path()) {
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

// mapsBetween reports whether a function from the types in to those out maps between two of them, and adds to composed
// each message it composes from rows, the import path of the package's own store rows.
func mapsBetween(rows string, in, out []*types.TypeName, composed map[*types.TypeName]bool) bool {
	maps := false
	for _, from := range in {
		for _, to := range out {
			switch {
			case from == to, isMessage(from) && isRow(rows, to):
			case isRow(rows, from) && isMessage(to):
				composed[to] = true
			default:
				maps = true
			}
		}
	}
	return maps
}

// isMessage reports whether t is a protobuf message: its pointer has protoc-gen-go's ProtoReflect method.
func isMessage(t *types.TypeName) bool {
	method := types.NewMethodSet(types.NewPointer(t.Type())).Lookup(nil, "ProtoReflect")
	if method == nil {
		return false
	}
	results := method.Type().(*types.Signature).Results()
	return results.Len() == 1 && results.At(0).Type().String() == "google.golang.org/protobuf/reflect/protoreflect.Message"
}

// isRow reports whether t is the package's own store rows or params: a struct in rows, the gen/ sqlc writes beside the
// store's code, that is no protobuf message. A composition is the one hand-written step between a store's rows and the
// API (RFC 8.2); any other struct, such as go-server's requests, maps. Two messages, two rows, and an enum on either
// side still map.
func isRow(rows string, t *types.TypeName) bool {
	_, ok := t.Type().Underlying().(*types.Struct)
	return ok && t.Pkg() != nil && t.Pkg().Path() == rows && !isMessage(t)
}

// listGenerated returns the generated types that carry data (isData) a tuple holds, through pointers, slices, arrays,
// channels, and maps' keys and values (scope.ListElements).
func listGenerated(tuple *types.Tuple) []*types.TypeName {
	var names []*types.TypeName
	for i := range tuple.Len() {
		for _, held := range scope.ListElements(tuple.At(i).Type()) {
			typ, ok := held.(*types.Named)
			if ok && typ.Obj().Pkg() != nil && scope.IsGenerated(typ.Obj().Pkg().Path()) && isData(typ) {
				names = append(names, typ.Obj())
			}
		}
	}
	return names
}

// isData reports whether a generated type carries data: a struct with an exported field, or an enum, a named integer or
// string. A handle such as sqlc's Queries carries none, so a function that reads a row through it maps nothing.
func isData(typ *types.Named) bool {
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
