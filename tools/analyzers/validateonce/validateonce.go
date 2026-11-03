// Package validateonce reports validation outside the boundary packages. Input is validated once, where it enters,
// and typed values are trusted after that; a second check elsewhere means the first one cannot be trusted. The
// environment enters the same way: server/config reads the server's once, at boot, and a main package may read its
// own; everything else takes its values from the configuration they pass in.
package validateonce

import (
	"go/ast"
	"go/types"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in product code, protovalidate outside the boundaries; JSON decoding into a type of ours outside
// the boundaries and the test harness, which decodes its own fixture files where they enter; and reading the
// environment outside server/config and main packages.
var Analyzer = &analysis.Analyzer{
	Name: "validateonce",
	Doc: "reports protovalidate outside the boundaries, JSON decoding into product types outside them and the " +
		"harness, and reading the environment outside server/config and main packages",
	Run: run,
}

// decoders maps each JSON decoding function to the index of its destination argument.
var decoders = map[string]int{
	"encoding/json.Unmarshal":                                                     1,
	"(*encoding/json.Decoder).Decode":                                             0,
	"google.golang.org/protobuf/encoding/protojson.Unmarshal":                     1,
	"(google.golang.org/protobuf/encoding/protojson.UnmarshalOptions).Unmarshal":  1,
	"(*google.golang.org/protobuf/encoding/protojson.UnmarshalOptions).Unmarshal": 1,
}

// environment are the functions that read the process's environment, called or passed as a value: os's, the folders
// os takes from it (HOME, XDG_CACHE_HOME, XDG_CONFIG_HOME and TMPDIR among them), and the syscall and
// golang.org/x/sys/unix ones that os's call.
var environment = map[string]bool{
	"os.Getenv": true, "os.LookupEnv": true, "os.Environ": true, "os.ExpandEnv": true,
	"os.UserHomeDir": true, "os.UserCacheDir": true, "os.UserConfigDir": true, "os.TempDir": true,
	"syscall.Getenv": true, "syscall.Environ": true,
	"golang.org/x/sys/unix.Getenv": true, "golang.org/x/sys/unix.Environ": true,
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) {
		return nil, nil
	}
	boundary := scope.Under(pass.Pkg.Path(), scope.Boundaries...)
	decodes := boundary || scope.Under(pass.Pkg.Path(), scope.Harness...)
	readsEnvironment := scope.Under(pass.Pkg.Path(), scope.Config) ||
		strings.TrimSuffix(pass.Pkg.Name(), "_test") == "main"
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				obj := pass.TypesInfo.Uses[node]
				if !boundary && obj != nil && obj.Pkg() != nil && scope.Under(obj.Pkg().Path(), scope.Validators...) {
					pass.Reportf(node.Pos(), "protovalidate runs once, at the boundary: trust the typed message here")
				}
				if fn, ok := obj.(*types.Func); ok && !readsEnvironment && environment[fn.FullName()] {
					pass.Reportf(node.Pos(), "%s reads the environment, which only server/config and a main package "+
						"read: take the value from the configuration they pass in", fn.FullName())
				}
			case *ast.CallExpr:
				if !decodes {
					checkDecode(pass, node)
				}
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

// ours returns the first named type of ours that typ holds, through pointers, slices, arrays, channels, and maps' keys
// and values (scope.Elements).
func ours(typ types.Type) *types.Named {
	for _, held := range scope.Elements(typ) {
		if named, ok := held.(*types.Named); ok && named.Obj().Pkg() != nil &&
			scope.Under(named.Obj().Pkg().Path(), scope.Root) {
			return named
		}
	}
	return nil
}
