// Package scope answers where the code an analyzer or audit metric sees lives: which package, whether it is generated
// or a boundary, and whether a file is a test.
package scope

import (
	"go/ast"
	"go/types"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
)

// Root is the import path of the v3 workspace's top level; every v3 module sits under it.
const Root = "telephone.computer"

// Connect is the import path of Connect's Go runtime, which serves and calls the server API.
const Connect = "connectrpc.com/connect"

// Sensitive is the import path of shared/sensitive, whose types are the only ones raw content travels in.
const Sensitive = Root + "/shared/sensitive"

// A schema package's generated Go has two packages beside its own, named for it with a suffix: its Connect code, as
// protoc-gen-connect-go names it, and its server's side, as tools/codegen's go-server writes it (apiv1connect and
// apiv1server for api.v1).
const (
	ConnectSuffix = "connect"
	ServerSuffix  = "server"
)

// Under reports whether pkgPath is one of roots or a package inside one of them. An external test package
// (path_test) belongs to the package it tests.
func Under(pkgPath string, roots ...string) bool {
	return Within(strings.TrimSuffix(pkgPath, "_test"), roots...)
}

// Within reports whether path is one of roots or inside one of them, path element by element: a module or import path
// as it is, with no _test package folded into the package it tests.
func Within(path string, roots ...string) bool {
	for _, root := range roots {
		if path == root || strings.HasPrefix(path, root+"/") {
			return true
		}
	}
	return false
}

// TestFile reports whether file is a _test.go file.
func TestFile(pass *analysis.Pass, file *ast.File) bool {
	return strings.HasSuffix(pass.Fset.File(file.Pos()).Name(), "_test.go")
}

// Product reports whether the pass is over product code: the core, the server or the shared module.
func Product(pass *analysis.Pass) bool {
	return Under(pass.Pkg.Path(), Root+"/core", Root+"/server", Root+"/shared")
}

// Config is the import path of server/config, which reads the server's environment once, at boot, into one typed
// Config (RFC 8.3). Besides it, only a main package reads the environment.
const Config = Root + "/server/config"

// Boundaries are the packages that validate what enters: the Connect interceptor, the store webhooks' decoders, the
// server's environment, the Matrix side, and generated code (RFC 8.3).
var Boundaries = []string{
	Root + "/server/api", Root + "/server/billing", Config, Root + "/core/bridge", Root + "/shared/gen",
}

// Validators are the protovalidate modules, and Connect's interceptor that runs protovalidate, which only Boundaries
// call.
var Validators = []string{
	"buf.build/go/protovalidate", "github.com/bufbuild/protovalidate-go", "connectrpc.com/validate",
}

// Harness are the test harness's packages: the template database files, the strict HTTP stub with its cassettes, the
// captured log with the content sentinel, and the child process a test is killed in (the fake clock is the standard
// library's testing/synctest). They alone hold the tests' shared helpers, and they decode their own fixture files,
// which is where those enter.
var Harness = []string{
	Root + "/shared/sqlitetest", Root + "/shared/httpstub", Root + "/shared/logtest", Root + "/shared/killtest",
}

// Recovers are the packages where a call or a deferred job enters and a panic fails exactly that one unit (RFC §7.4):
// the only product code whose recover() the catchall audit admits. A package joins in a reviewed commit, with a test
// that its log keeps a panic's type and frames but never its value, and the security engineer's review. Connect and
// net/http recover calls and routes in their own code, so server/api is not listed.
var Recovers = []string{Root + "/server/deferred"}

// Elements are the types a value of type t holds through pointers, slices, arrays, channels and maps (key, then value),
// each followed down to the first type that is none of these: t itself when it is none. A named type is not looked
// through, whatever its underlying type; nor is a struct. Nil for a nil t.
func Elements(t types.Type) []types.Type {
	switch u := types.Unalias(t).(type) {
	case nil:
		return nil
	case *types.Pointer:
		return Elements(u.Elem())
	case *types.Slice:
		return Elements(u.Elem())
	case *types.Array:
		return Elements(u.Elem())
	case *types.Chan:
		return Elements(u.Elem())
	case *types.Map:
		return append(Elements(u.Key()), Elements(u.Elem())...)
	default:
		return []types.Type{u}
	}
}

// Generated reports whether pkgPath holds generated code: a package under Root with a gen element in its path, since
// generated code lives under gen/ and is never edited (RFC 8.1). Its types are the schema's or the database's.
func Generated(pkgPath string) bool {
	return Under(pkgPath, Root) && slices.Contains(strings.Split(strings.TrimSuffix(pkgPath, "_test"), "/"), "gen")
}
