// Package scope answers where the code an analyzer or audit metric sees lives: which package, whether it is generated
// or a boundary, and whether a file is a test.
package scope

import (
	"go/ast"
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

// Short is the import path of a package of ours as messages name it, and as its folder lies under the repository's
// root: shared/window for telephone.computer/shared/window.
func Short(pkgPath string) string { return strings.TrimPrefix(pkgPath, Root+"/") }

// Connect is the import path of Connect's Go runtime, which serves and calls the server API.
const Connect = "connectrpc.com/connect"

// Sensitive is the import path of shared/sensitive, whose types are the only ones raw content and the server's
// secrets travel in.
const Sensitive = Root + "/shared/sensitive"

// ContentPath are the packages that read raw content (RFC §7.4): the pipeline and its OpenAI client. Only they may
// reveal raw content (sensitive.RevealText and RevealMedia), and they hold the content path's own rules.
var ContentPath = []string{Root + "/server/ingest", Root + "/server/llm"}

// Encoders are request encoders and consumers of secrets and identifiers. A revealed value may go to these functions
// (tools/analyzers/sensitive), whose bodies hand it only to other packages' functions: server/llm's functions that
// write a request's body, whose output holds the content it was given; server/ingest's MatchMemories, Space search's
// one MATCH step, which binds a target's words into one tenant query and returns only its rows and a wrapped error;
// and the one function per secret that uses it:
// the API key into a request's header, the bucket's key into the storage client's signer, an ID token (a sign-in's or
// a Pub/Sub push's) and the development key into the token's decoding, a sign-in's nonce into its digest, an invite
// link's token into the digest control.db finds the link by, the App Store key into its signer, a store API's token
// and FCM's access token into a request's header, a doorbell into FCM's message body or the core OS push decoder,
// a Google service account's key into its parser, and a push token's echoed challenge into its constant-time comparison.
var Encoders = []string{
	Root + "/server/llm.encode", Root + "/server/llm.encodeForm", Root + "/server/llm.authorize",
	Root + "/server/ingest.MatchMemories",
	Root + "/server/replica.credentials", Root + "/server/identity/idtoken.verify",
	"(" + Root + "/server/identity/idtoken.provider).decode", Root + "/server/identity.LinkDigest",
	Root + "/server/billing.parseKey", Root + "/server/billing.authorize", Root + "/server/push/fcm.authorize",
	Root + "/server/push/fcm.encodeMessage", Root + "/core/doorbell.Decode",
	Root + "/server/google.parseKey", Root + "/server/identity.echoes",
}

// Sender is the one function that sends what the request encoder wrote, to OpenAI.
const Sender = "(*" + Root + "/server/llm.Gateway).post"

// Answers are the gateway's calls whose results, but an error, may hold what an OpenAI answer held: the memories it
// extracted and the messages it classified, which the pipeline keeps.
var Answers = []string{"(*" + Root + "/server/llm.Gateway).Extract", "(*" + Root + "/server/llm.Gateway).Classify"}

// SecretReaders are the packages that check or use a secret, a credential: they may reveal one
// (sensitive.RevealSecret). server/identity checks the sign-in providers' ID tokens and issues and checks sessions;
// server/llm sends OpenAI its API key; server/replica signs the bucket's requests with its key; server/billing signs
// its requests to the App Store Server API with the owner's App Store Connect key, and sends Play the access token
// server/google gives for the Play service account; server/push/fcm sends FCM the access token server/google gives for
// the FCM service account; server/google signs a service account's assertions with its key.
var SecretReaders = []string{
	Root + "/server/identity", Root + "/server/llm", Root + "/server/replica", Root + "/server/billing",
	Root + "/server/push/fcm", Root + "/server/google",
}

// IdentifierReaders are the packages that may reveal an opaque push identifier (sensitive.RevealIdentifier):
// server/push/fcm writes the doorbell into the FCM request, and core/doorbell decodes the OS push payload.
var IdentifierReaders = []string{Root + "/server/push/fcm", Root + "/core/doorbell"}

// SecretFields are the packages that issue or check a credential a schema message carries, so they may use a field
// that declares SENSITIVITY_SECRET (tools/analyzers/content): server/identity, which checks a sign-in's ID token and
// nonce and issues its session token, and issues and checks a Space's invite link. The other secret readers use a key from the server's configuration, never a
// field.
var SecretFields = []string{Root + "/server/identity"}

// A schema package's generated Go has two packages beside its own, named for it with a suffix: its Connect code, as
// protoc-gen-connect-go names it, and its server's side, as tools/codegen's go-server writes it (apiv1connect and
// apiv1server for api.v1).
const (
	ConnectSuffix = "connect"
	ServerSuffix  = "server"
)

// HostService is the one service the app answers and the core calls: the platform host. Every other service of the
// core's schema is the core's, which the apps call. The schema marks it by nothing but its name, so the generator and
// the tools that tell its side from the core's read the name here.
const HostService = "PlatformHostService"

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

// Products are the product modules: the core, the server and the shared module.
var Products = []string{Root + "/core", Root + "/server", Root + "/shared"}

// Product reports whether the pass is over product code, in one of Products.
func Product(pass *analysis.Pass) bool {
	return Under(pass.Pkg.Path(), Products...)
}

// Tools is the import path of the tools module, which holds the development tools and never ships.
const Tools = Root + "/tools"

// CoreRuns are the modules whose code the core runs, which the apps' binds link: the core, and the shared module,
// whose code cannot know whether the core or the server called it.
var CoreRuns = []string{Root + "/core", Root + "/shared"}

// Config is the import path of server/config, which reads the server's environment once, at boot, into one typed
// Config (RFC 8.3). Besides it, only a main package reads the environment.
const Config = Root + "/server/config"

// Boundaries are the packages that validate what enters: a call's session header and the Connect interceptor, the
// store webhooks' decoders, the identity providers' tokens, the server's environment, the bucket's listing that a
// restore reads, OpenAI's answers (server/llm checks each against its schema, the memory contract and the call it
// answers), FCM's answers to a send (server/push/fcm), Google's token endpoint's answers (server/google),
// the kernel's answers on the machine and the build (server/harden checks the process's uids and gids, the swap and
// the binary's build information (Trimmed) at boot, server/alert the data volume's blocks), the Matrix side, a
// recording (Replay checks its format version, its listed types and, in review, every value against the scrubber's
// rules), the OS push decoder (core/doorbell), and generated code (RFC 8.3). The push relay (server/push) looks the
// secret in its path up by digest and drops its body unread.
var Boundaries = []string{
	Root + "/server/identity/session", Root + "/server/api", Root + "/server/billing", Root + "/server/identity/idtoken",
	Config, Root + "/server/replica", Root + "/server/llm", Root + "/server/push/fcm", Root + "/server/google",
	Root + "/server/harden", Root + "/server/alert", Root + "/core/bridge", Root + "/core/doorbell", Replay,
	Root + "/shared/gen",
}

// Networks is the import path of core/networks, which holds a package per network (RFC 5.3): with Replay and the
// fakes of a network's servers, the only code that imports a network's protocol library and connector, or decides by
// a network's name (NetworkSpecific).
const Networks = Root + "/core/networks"

// Replay is the import path of core/replay, which records the protocol libraries' events below their connectors,
// scrubbed, and plays them back (RFC 9.2). It is the one package outside Networks that holds the protocol libraries'
// own types, and it never ships in a release build.
const Replay = Root + "/core/replay"

// NetworkSpecific are the packages that may import a network's protocol library (the upstream analyzer) and decide
// by a network's name or address format (the networkname analyzer): Networks; Replay, whose scrubber reads the
// protocol libraries' own types and so their address formats (which string is a JID, which chat is one-to-one); and
// the harness's fake of WhatsApp's servers, which speaks WhatsApp's protocol to whatsmeow as the servers do. Neither
// of the last two ships in a release build.
var NetworkSpecific = []string{Networks, Replay, Root + "/core/harness/phone"}

// Validators are the protovalidate modules, and Connect's interceptor that runs protovalidate, which only Boundaries
// call.
var Validators = []string{
	"buf.build/go/protovalidate", "github.com/bufbuild/protovalidate-go", "connectrpc.com/validate",
}

// Cgo are the core's packages that may import C, each by a proposal: C code reads any Go memory, sensitive values
// included, and links native code into both phones' apps. None does today. Under server/ and shared/ none may.
var Cgo []string

// Harness are the test harness's packages: the template database files, the strict HTTP stub with its cassettes, the
// captured log with the content sentinel and the lines it waits for, the child process a test is killed in, the golden
// files a test's output is held to (the fake clock is the standard library's testing/synctest), the server's data
// directories built as the server opens them, the server's API served as the server serves it, the replica's wait for a
// landed copy, authz's answer as a handler asks for it, the networks' seed cases a replay reads, the fake of WhatsApp's
// servers a linked client connects to, the check of an envelope server/sentry sends, FCM as the FCM sender meets it and
// the doorbells it rang, the deferred ticker with the kinds a case runs, the search formats no migration has shipped,
// bridgev2's own Bridge over a test network connector, our server as the core's memory windows meet it, and the app as
// the core meets it. They alone hold the tests' shared helpers, and they decode their own fixture files, which is
// where those enter.
var Harness = []string{
	Root + "/shared/harness/templates", Root + "/shared/harness/stub", Root + "/shared/harness/sink",
	Root + "/shared/harness/killer", Root + "/shared/harness/encoder", Root + "/core/harness/golden",
	Root + "/core/harness/recordings", Root + "/core/harness/phone", Root + "/core/harness/network",
	Root + "/core/harness/backend", Root + "/core/harness/app", Root + "/server/store/storetest",
	Root + "/server/api/apitest", Root + "/server/replica/replicatest", Root + "/server/authz/authztest",
	Root + "/server/sentry/sentrytest", Root + "/server/push/fcm/fcmtest", Root + "/server/deferred/deferredtest",
}

// Sinks are the packages that print or keep what they are given, each with the packages inside it (Under): fmt, log
// and log/slog; errors, whose errors' text is what they were given; Sentry's client; zerolog, bridgev2's logger,
// which the core reaches through each login's Log; and exzerolog, mautrix's helpers for zerolog, which fill the arrays
// and writers an event logs.
var Sinks = []string{"errors", "fmt", "log", "github.com/getsentry/sentry-go", "github.com/rs/zerolog",
	"go.mau.fi/util/exzerolog"}

// Sink names the function call prints or keeps its arguments through, a function of Sinks or panic, print or
// println; or "".
func Sink(info *types.Info, call *ast.CallExpr) string {
	switch fn := typeutil.Callee(info, call).(type) {
	case *types.Builtin:
		if fn.Name() == "panic" || fn.Name() == "print" || fn.Name() == "println" {
			return fn.Name()
		}
	case *types.Func:
		if pkg := fn.Pkg(); pkg != nil && Under(pkg.Path(), Sinks...) {
			return fn.FullName()
		}
	}
	return ""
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

// InGen reports whether the slash-separated path of a file lies in a folder named gen: generated code lives under gen/
// and is never edited (RFC 8.1), and check:gen fails on any file there that no generator writes.
func InGen(file string) bool {
	return slices.Contains(strings.Split(path.Dir(file), "/"), "gen")
}

// Generated reports whether pkgPath holds generated code: a package under Root whose files lie InGen. Its types are
// the schema's or the database's.
func Generated(pkgPath string) bool {
	return Under(pkgPath, Root) && InGen(strings.TrimSuffix(pkgPath, "_test")+"/") // its files lie in the folder it names
}

// GeneratedFile reports whether file is generated, and so no rule's to check: a file with Go's "Code generated ...
// DO NOT EDIT." header in a Generated package, or a file the go command wrote for the build that stands for none of
// ours (cgo's _cgo_gotypes.go and _cgo_import.go, go test's main). Outside gen/ the header is a claim that any
// hand-written file can make, so it decides nothing there, and the file is checked like the rest.
func GeneratedFile(pass *analysis.Pass, file *ast.File) bool {
	return Generated(pass.Pkg.Path()) && ast.IsGenerated(file) || written(pass, file) && !remapped(pass, file)
}

// CodeFile reports whether file is the package's own code, which a rule that spares tests checks: neither a test
// (TestFile) nor generated (GeneratedFile).
func CodeFile(pass *analysis.Pass, file *ast.File) bool {
	return !GeneratedFile(pass, file) && !TestFile(pass, file)
}

// CgoCopy reports whether file is cmd/cgo's copy of a hand-written file that imports C: a file the go command wrote
// whose //line maps the package clause back to that file. The copy keeps the file's comments, maps every position
// back to it, and turns import "C" into import _ "unsafe"; it stands for the hand-written file, so it is checked.
func CgoCopy(pass *analysis.Pass, file *ast.File) bool {
	return written(pass, file) && remapped(pass, file)
}

// written reports whether the go command wrote file rather than reading it from a source folder. It compiles a source
// file only when the name ends in .go and begins with neither _ nor ., so any other name is its own: go list keeps
// what it writes in the build cache under content hashes, and a build's work folder names cgo's _cgo_gotypes.go.
func written(pass *analysis.Pass, file *ast.File) bool {
	name := filepath.Base(pass.Fset.File(file.Package).Name())
	return !strings.HasSuffix(name, ".go") || strings.HasPrefix(name, "_") || strings.HasPrefix(name, ".")
}

// remapped reports whether a //line directive maps file's package clause to another file.
func remapped(pass *analysis.Pass, file *ast.File) bool {
	return pass.Fset.PositionFor(file.Package, true).Filename != pass.Fset.File(file.Package).Name()
}
