// Package validateonce reports validation outside the boundary packages. Input is validated once, where it enters,
// and typed values are trusted after that; a second check elsewhere means the first one cannot be trusted.
package validateonce

import (
	"go/ast"
	"go/types"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/analyzers/internal/scope"
)

// Analyzer reports protovalidate, and JSON decoding into a type of ours, in product code outside the boundaries.
var Analyzer = &analysis.Analyzer{
	Name: "validateonce",
	Doc:  "reports protovalidate and JSON decoding into product types outside the boundary packages",
	Run:  run,
}

// boundaries validate what enters: the Connect interceptor, the store webhooks' decoders, the Matrix side, and
// generated code.
var boundaries = []string{
	scope.Root + "/server/api",
	scope.Root + "/server/billing",
	scope.Root + "/core/bridge",
	scope.Root + "/shared/gen",
}

// validators are the protovalidate modules.
var validators = []string{"buf.build/go/protovalidate", "github.com/bufbuild/protovalidate-go"}

// decoders maps each JSON decoding function to the index of its destination argument.
var decoders = map[string]int{
	"encoding/json.Unmarshal":                                                     1,
	"(*encoding/json.Decoder).Decode":                                             0,
	"google.golang.org/protobuf/encoding/protojson.Unmarshal":                     1,
	"(google.golang.org/protobuf/encoding/protojson.UnmarshalOptions).Unmarshal":  1,
	"(*google.golang.org/protobuf/encoding/protojson.UnmarshalOptions).Unmarshal": 1,
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) || scope.Under(pass.Pkg.Path(), boundaries...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				if obj := pass.TypesInfo.Uses[node]; obj != nil && obj.Pkg() != nil && isValidator(obj.Pkg().Path()) {
					pass.Reportf(node.Pos(), "protovalidate runs once, at the boundary: trust the typed message here")
				}
			case *ast.CallExpr:
				checkDecode(pass, node)
			}
			return true
		})
	}
	return nil, nil
}

func checkDecode(pass *analysis.Pass, call *ast.CallExpr) {
	fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func)
	if !ok {
		return
	}
	index, ok := decoders[fn.FullName()]
	if !ok || index >= len(call.Args) {
		return
	}
	if named := ours(pass.TypesInfo.TypeOf(call.Args[index])); named != nil {
		pass.Reportf(call.Pos(), "decoding into %s outside a boundary: decode once where it enters, then pass the typed value",
			named.Obj().Name())
	}
}

// ours returns the named type of ours that typ holds, through pointers and one level of slice, array or map.
func ours(typ types.Type) *types.Named {
	typ = deref(typ)
	switch container := typ.(type) {
	case *types.Slice:
		typ = deref(container.Elem())
	case *types.Array:
		typ = deref(container.Elem())
	case *types.Map:
		typ = deref(container.Elem())
	}
	named, ok := types.Unalias(typ).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || !scope.Under(named.Obj().Pkg().Path(), scope.Root) {
		return nil
	}
	return named
}

func deref(typ types.Type) types.Type {
	if pointer, ok := types.Unalias(typ).(*types.Pointer); ok {
		return pointer.Elem()
	}
	return typ
}

func isValidator(path string) bool {
	for _, root := range validators {
		if path == root || strings.HasPrefix(path, root+"/") {
			return true
		}
	}
	return false
}
