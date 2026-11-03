// Package validateonce reports validation outside the boundary packages. Input is validated once, where it enters,
// and typed values are trusted after that; a second check elsewhere means the first one cannot be trusted. The
// environment enters the same way: server/config reads the server's once, at boot, and a main package may read its
// own; everything else takes its values from the configuration they pass in.
//
// No product code names a path under /proc, where it reads what the rules keep it from with no function they list:
// /proc/self/environ is the environment, past the one read server/config makes; /proc/self/mem is any Go memory, a
// shared/sensitive value's hidden content included; and another process's entries are its secrets. A need comes by
// proposal.
package validateonce

import (
	"go/ast"
	"go/constant"
	"go/types"
	"path"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in product code, protovalidate outside the boundaries; JSON decoding into a type of ours outside
// the boundaries and the test harness, which decodes its own fixture files where they enter; reading the environment
// outside server/config and main packages, TMPDIR through a temporary file or folder made without a folder outside the
// harness too, whose files outlive a test; and anywhere, a constant path under /proc.
var Analyzer = &analysis.Analyzer{
	Name: "validateonce",
	Doc: "reports protovalidate outside the boundaries, JSON decoding into product types outside them and the " +
		"harness, reading the environment outside server/config and main packages, and constant paths under /proc",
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
	readsTemporary := readsEnvironment || scope.Under(pass.Pkg.Path(), scope.Harness...)
	for _, file := range pass.Files {
		given := map[*ast.Ident]bool{} // the temporary functions called with a folder
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				obj := pass.TypesInfo.Uses[node]
				if !boundary && obj != nil && obj.Pkg() != nil && scope.Under(obj.Pkg().Path(), scope.Validators...) {
					pass.Reportf(node.Pos(), "protovalidate runs once, at the boundary: trust the typed message here")
				}
				fn, ok := obj.(*types.Func)
				if ok && !readsEnvironment && environment[fn.FullName()] {
					pass.Reportf(node.Pos(), "%s reads the environment, which only server/config and a main package "+
						"read: take the value from the configuration they pass in", fn.FullName())
				}
				if ok && !readsTemporary && temporary[fn.FullName()] && !given[node] {
					pass.Reportf(node.Pos(), "%s without a folder reads TMPDIR, the environment, which only "+
						"server/config, a main package and the harness read: pass the folder in", fn.FullName())
				}
			case *ast.CallExpr:
				if !decodes {
					checkDecode(pass, node)
				}
				markGiven(pass, node, given)
			}
			return true
		})
		checkProc(pass, file)
	}
	return nil, nil
}

// temporary are os's functions that make a temporary file or folder in the folder their first argument names, and in
// TMPDIR's when it is empty. Passed as a value, one may be called with an empty folder.
var temporary = map[string]bool{"os.MkdirTemp": true, "os.CreateTemp": true}

// markGiven marks the function call calls in given when it is a temporary one called with a folder: any first
// argument but the constant "".
func markGiven(pass *analysis.Pass, call *ast.CallExpr, given map[*ast.Ident]bool) {
	var ident *ast.Ident
	switch fun := ast.Unparen(call.Fun).(type) {
	case *ast.Ident:
		ident = fun
	case *ast.SelectorExpr:
		ident = fun.Sel
	default:
		return
	}
	fn, ok := pass.TypesInfo.Uses[ident].(*types.Func)
	if !ok || !temporary[fn.FullName()] || len(call.Args) == 0 {
		return
	}
	if value := pass.TypesInfo.Types[call.Args[0]].Value; value == nil || constant.StringVal(value) != "" {
		given[ident] = true
	}
}

// checkProc reports each constant path under /proc, however it is spelled: a literal, a named constant, a sum of
// constants, or what filepath.Join or path.Join makes of constant leading arguments.
func checkProc(pass *analysis.Pass, file *ast.File) {
	ast.Inspect(file, func(node ast.Node) bool {
		expr, ok := node.(ast.Expr)
		if !ok {
			return true
		}
		if value, ok := joined(pass, expr); ok && underProc(value) {
			reportProc(pass, expr, value)
			return false
		}
		value := pass.TypesInfo.Types[expr].Value
		if value == nil || value.Kind() != constant.String {
			return true
		}
		if underProc(constant.StringVal(value)) {
			reportProc(pass, expr, constant.StringVal(value))
		}
		return false // the outermost constant expression holds the path; its operands are reported with it
	})
}

func reportProc(pass *analysis.Pass, expr ast.Expr, value string) {
	pass.Reportf(expr.Pos(), "%q is under /proc, which reads the environment and any memory past the rules: take "+
		"the value from the configuration, or propose the need", value)
}

// joined returns the path that a call of filepath.Join or path.Join makes of its leading constant arguments, the
// path's start when a later argument is not constant.
func joined(pass *analysis.Pass, expr ast.Expr) (string, bool) {
	call, ok := expr.(*ast.CallExpr)
	if !ok {
		return "", false
	}
	if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); !ok ||
		fn.FullName() != "path/filepath.Join" && fn.FullName() != "path.Join" {
		return "", false
	}
	var elements []string
	for _, arg := range call.Args { // a spread slice is not constant
		value := pass.TypesInfo.Types[arg].Value
		if value == nil || value.Kind() != constant.String {
			break
		}
		elements = append(elements, constant.StringVal(value))
	}
	return path.Join(elements...), len(elements) > 0
}

// underProc reports whether p names /proc or a path under it, however it is spelled ("//proc", "/./proc",
// "/tmp/../proc"). A relative path reaches it too, by climbing, or from a working directory of / (systemd's default for
// a service); proc alone, relative, is a word.
func underProc(p string) bool {
	p = path.Clean(p)
	rooted := strings.HasPrefix(p, "/")
	for strings.HasPrefix(p, "../") {
		p, rooted = strings.TrimPrefix(p, "../"), true
	}
	p = strings.TrimPrefix(p, "/")
	return strings.HasPrefix(p, "proc/") || p == "proc" && rooted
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
