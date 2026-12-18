// Package scope answers where the code an analyzer or audit metric sees lives, and where each of our rules applies:
// which package, whether it is generated or a boundary, whether a file is a test, and what lint.yml says of each rule
// and place (proposal 0032).
package scope

import (
	"go/ast"
	"go/token"
	"go/types"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"
)

// Root is the import path of the v3 workspace's top level; every v3 module sits under it.
const Root = "telephone.computer"

// ShortenPath returns the import path of a package of ours as messages name it, and as its folder lies under the
// repository's root: shared/window for telephone.computer/shared/window.
func ShortenPath(pkgPath string) string { return strings.TrimPrefix(pkgPath, Root+"/") }

// Connect is the import path of Connect's Go runtime, which serves and calls the server API.
const Connect = "connectrpc.com/connect"

// Sensitive is the import path of shared/sensitive (lint.yml's place sensitive).
var Sensitive = readPlacePackage("sensitive")

// ContentPath are the packages that read raw content (lint.yml's place content-path).
var ContentPath = listPlacePackages("content-path")

// Encoders are the functions a revealed value may go to (lint.yml's place encoders).
var Encoders = listPlaceFunctions("encoders")

// Sender is the one function that sends what the request encoder wrote (lint.yml's place sender).
var Sender = readPlaceFunction("sender")

// Answers are the gateway's calls whose results may hold what an OpenAI answer held (lint.yml's place answers).
var Answers = listPlaceFunctions("answers")

// SecretReaders are the packages that may reveal a secret (lint.yml's place secret-readers).
var SecretReaders = listPlacePackages("secret-readers")

// IdentifierReaders are the packages that may reveal a push identifier (lint.yml's place identifier-readers).
var IdentifierReaders = listPlacePackages("identifier-readers")

// SecretFields are the packages that may use a field that declares SENSITIVITY_SECRET (lint.yml's place
// secret-fields).
var SecretFields = listPlacePackages("secret-fields")

// A schema package's generated Go has two packages beside its own, named for it with a suffix: its Connect code, as
// protoc-gen-connect-go names it, and its server's side, as tools/cmd/codegen's go-server writes it (apiv1connect and
// apiv1server for api.v1).
const (
	ConnectSuffix = "connect"
	ServerSuffix  = "server"
)

// ServerFileSuffix ends the name of each file go-server writes per schema file in a server package: a service's handler
// interface, its Connect handler, and the converters of its requests and replies. Its reply converters are the one
// generated code outside the content path that may reveal a Text, into a response's content field (tools/lint/sensitive,
// proposal 0048).
const ServerFileSuffix = ".server.go"

// HostService is the one service the app answers and the core calls: the platform host. Every other service of the
// core's schema is the core's, which the apps call. The schema marks it by nothing but its name, so the generator and
// the tools that tell its side from the core's read the name here.
const HostService = "PlatformHostService"

// LifecycleService is the one service of the core that only the platform adapter calls: it starts and stops the core's
// machinery. The generator emits it as a type of its own, apart from the one the screens are given, so a screen cannot
// compile a lifecycle call. The schema marks it by nothing but its name, so the generator reads the name here.
const LifecycleService = "LifecycleService"

// IsUnder reports whether pkgPath is one of roots or a package inside one of them. An external test package
// (path_test) belongs to the package it tests.
func IsUnder(pkgPath string, roots ...string) bool {
	return IsWithin(strings.TrimSuffix(pkgPath, "_test"), roots...)
}

// IsWithin reports whether path is one of roots or inside one of them, path element by element: a module or import path
// as it is, with no _test package folded into the package it tests.
func IsWithin(path string, roots ...string) bool {
	for _, root := range roots {
		if path == root || strings.HasPrefix(path, root+"/") {
			return true
		}
	}
	return false
}

// FindFile returns the path from the repository's root of the file pos lies in, as the package's import path places
// it: a file of telephone.computer/server/llm is server/llm/<name>, in the repository and in an analyzer's testdata
// alike. A //line directive's file stands for the one the go command wrote.
func FindFile(pass *analysis.Pass, pos token.Pos) string {
	name := filepath.Base(pass.Fset.Position(pos).Filename)
	return path.Join(ShortenPath(strings.TrimSuffix(pass.Pkg.Path(), "_test")), name)
}

// IsTestFile reports whether file is a _test.go file.
func IsTestFile(pass *analysis.Pass, file *ast.File) bool {
	return strings.HasSuffix(pass.Fset.File(file.Pos()).Name(), "_test.go")
}

// Products are the product modules (lint.yml's place products).
var Products = listPlacePackages("products")

// ProductFolders are Products as folders from the repository's root, where a walk of their files starts.
var ProductFolders = listFolders(Products)

// listFolders returns pkgPaths, packages of ours, as folders from the repository's root.
func listFolders(pkgPaths []string) []string {
	out := make([]string, 0, len(pkgPaths))
	for _, p := range pkgPaths {
		out = append(out, ShortenPath(p))
	}
	return out
}

// IsProduct reports whether the pass is over product code, in one of Products.
func IsProduct(pass *analysis.Pass) bool {
	return IsUnder(pass.Pkg.Path(), Products...)
}

// Tools is the import path of the tools module (lint.yml's place tools).
var Tools = readPlacePackage("tools")

// CoreRuns are the modules whose code the core runs (lint.yml's place core-runs).
var CoreRuns = listPlacePackages("core-runs")

// ServerRuns are the modules whose code the server runs (lint.yml's place server-runs).
var ServerRuns = listPlacePackages("server-runs")

// Shared is the import path of the shared module, which both sides import (lint.yml's place shared).
var Shared = readPlacePackage("shared")

// Door is the import path of server/authz, the one door of Space authorization, which alone reads the guarded tables
// (lint.yml's place door).
var Door = readPlacePackage("door")

// DesignSystem is the folder of the iOS design system's sources, whose previews show their components' boards
// (lint.yml's place design-system).
var DesignSystem = readPlaceFile("design-system")

// Features is the folder of the iOS feature screens, whose previews show one view of their own each (lint.yml's place
// features).
var Features = readPlaceFile("features")

// Logging is the import path of shared/logging, the one logger product code logs through (lint.yml's place logging).
var Logging = readPlacePackage("logging")

// Config is the import path of server/config, which alone reads the server's environment (lint.yml's place config).
var Config = readPlacePackage("config")

// Boundaries are the packages that validate what enters (lint.yml's place boundaries).
var Boundaries = listPlacePackages("boundaries")

// Networks is the import path of core/networks, a package per network (lint.yml's place networks).
var Networks = readPlacePackage("networks")

// Replay is the import path of core/replay, the recorder and the player (lint.yml's place replay).
var Replay = readPlacePackage("replay")

// NetworkSpecific are the packages that may import a network's protocol library and decide by a network's name
// (lint.yml's place network-specific).
var NetworkSpecific = listPlacePackages("network-specific")

// Validators are the protovalidate modules, and Connect's interceptor that runs protovalidate, which only Boundaries
// call.
var Validators = []string{
	"buf.build/go/protovalidate", "github.com/bufbuild/protovalidate-go", "connectrpc.com/validate",
}

// Cgo are the packages of the apps' core build that may hold native code, each by a proposal, since native code can
// read any Go memory: the core's own that lint.yml's place cgo lists, then the upstream ones.
var Cgo = append(listPlacePackages("cgo"),
	"github.com/mattn/go-sqlite3", // proposal 0037: the bundled SQLite engine
	"go.mau.fi/webp",              // proposal 0026: libwebp's encoder, for a sticker the user sends
)

// Harness are the harness trees, which alone hold the tests' shared helpers (lint.yml's place harness).
var Harness = listPlacePackages("harness")

// Flows are the homes of behaviour tests, one per side, whose tests drive a flow through the public API (lint.yml's
// place flows).
var Flows = listPlacePackages("flows")

// Sinks are the packages that print or keep what they are given, each with the packages inside it (IsUnder): fmt, log
// and log/slog; errors, whose errors' text is what they were given; Sentry's client; zerolog, bridgev2's logger,
// which the core reaches through each account's Log; and exzerolog, mautrix's helpers for zerolog, which fill the
// arrays and writers an event logs.
var Sinks = []string{"errors", "fmt", "log", "github.com/getsentry/sentry-go", "github.com/rs/zerolog",
	"go.mau.fi/util/exzerolog"}

// FindSink names the function call prints or keeps its arguments through, a function of Sinks or panic, print or
// println; or "".
func FindSink(info *types.Info, call *ast.CallExpr) string {
	switch fn := typeutil.Callee(info, call).(type) {
	case *types.Builtin:
		if fn.Name() == "panic" || fn.Name() == "print" || fn.Name() == "println" {
			return fn.Name()
		}
	case *types.Func:
		if pkg := fn.Pkg(); pkg != nil && IsUnder(pkg.Path(), Sinks...) {
			return fn.FullName()
		}
	}
	return ""
}

// Recovers are the packages whose recover() the catchall audit admits (lint.yml's place recovers).
var Recovers = listPlacePackages("recovers")

// ListElements returns the types a value of type t holds through pointers, slices, arrays, channels and maps (key, then
// value), each followed down to the first type that is none of these: t itself when it is none. A named type is not
// looked through, whatever its underlying type; nor is a struct. Nil for a nil t.
func ListElements(t types.Type) []types.Type {
	switch u := types.Unalias(t).(type) {
	case nil:
		return nil
	case *types.Pointer:
		return ListElements(u.Elem())
	case *types.Slice:
		return ListElements(u.Elem())
	case *types.Array:
		return ListElements(u.Elem())
	case *types.Chan:
		return ListElements(u.Elem())
	case *types.Map:
		return append(ListElements(u.Key()), ListElements(u.Elem())...)
	default:
		return []types.Type{u}
	}
}

// IsInGen reports whether the slash-separated path of a file lies in a folder named gen: generated code lives under
// gen/ and is never edited (RFC 8.1), and check:gen fails on any file there that no generator writes.
func IsInGen(file string) bool {
	return slices.Contains(strings.Split(path.Dir(file), "/"), "gen")
}

// IsGenerated reports whether pkgPath holds generated code: a package under Root whose files lie in gen (IsInGen).
// Its types are the schema's or the database's.
func IsGenerated(pkgPath string) bool {
	// Its files lie in the folder it names.
	return IsUnder(pkgPath, Root) && IsInGen(strings.TrimSuffix(pkgPath, "_test")+"/")
}

// IsGeneratedFile reports whether file is generated, and so no rule's to check: a file with Go's "Code generated ... DO
// NOT EDIT." header in a package IsGenerated reports, or a file the go command wrote for the build that stands for none
// of ours (cgo's _cgo_gotypes.go and _cgo_import.go, go test's main). Outside gen/ the header is a claim that any
// hand-written file can make, so it decides nothing there, and the file is checked like the rest.
func IsGeneratedFile(pass *analysis.Pass, file *ast.File) bool {
	return IsGenerated(pass.Pkg.Path()) && ast.IsGenerated(file) || isWritten(pass, file) && !isRemapped(pass, file)
}

// IsCodeFile reports whether file is the package's own code, which a rule that spares tests checks: neither a test
// (IsTestFile) nor generated (IsGeneratedFile).
func IsCodeFile(pass *analysis.Pass, file *ast.File) bool {
	return !IsGeneratedFile(pass, file) && !IsTestFile(pass, file)
}

// IsCgoCopy reports whether file is cmd/cgo's copy of a hand-written file that imports C: a file the go command wrote
// whose //line maps the package clause back to that file. The copy keeps the file's comments, maps every position
// back to it, and turns import "C" into import _ "unsafe"; it stands for the hand-written file, so it is checked.
func IsCgoCopy(pass *analysis.Pass, file *ast.File) bool {
	return isWritten(pass, file) && isRemapped(pass, file)
}

// isWritten reports whether the go command wrote file rather than reading it from a source folder. It compiles a source
// file only when the name ends in .go and begins with neither _ nor ., so any other name is its own: go list keeps
// what it writes in the build cache under content hashes, and a build's work folder names cgo's _cgo_gotypes.go.
func isWritten(pass *analysis.Pass, file *ast.File) bool {
	name := filepath.Base(pass.Fset.File(file.Package).Name())
	return !strings.HasSuffix(name, ".go") || strings.HasPrefix(name, "_") || strings.HasPrefix(name, ".")
}

// isRemapped reports whether a //line directive maps file's package clause to another file.
func isRemapped(pass *analysis.Pass, file *ast.File) bool {
	return pass.Fset.PositionFor(file.Package, true).Filename != pass.Fset.File(file.Package).Name()
}
