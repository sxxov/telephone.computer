// Package upstream reports code that reaches around mautrix instead of using it as designed: upstream's Dangerous*
// escape hatches, SQL against an upstream database, protocol clients imported outside core/networks, and the WhatsApp
// connector's stats hooks.
package upstream

import (
	"go/ast"
	"go/types"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/analyzers/newmc"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports Dangerous* upstream APIs, raw SQL or raw handles on go.mau.fi/util/dbutil (the only way into an
// upstream database), imports of protocol clients or connectors outside core/networks, and calls to the WhatsApp
// connector's stats hooks.
var Analyzer = &analysis.Analyzer{
	Name: "upstream",
	Doc:  "reports Dangerous* upstream APIs, SQL on upstream databases, protocol clients outside core/networks and stats hooks",
	Run:  run,
}

const (
	dbutil   = "go.mau.fi/util/dbutil"
	networks = scope.Root + "/core/networks"
)

// upstreams are the module roots of mautrix and its protocol libraries.
var upstreams = []string{"go.mau.fi", "maunium.net/go/mautrix"}

// protocolClients are network-specific modules: protocol libraries and connectors. Only core/networks imports them;
// everything else sees networks through bridgev2.
var protocolClients = []string{"go.mau.fi/whatsmeow", "go.mau.fi/libsignal", "go.mau.fi/mautrix-"}

// rawHandles are dbutil members that hand out a connection to run SQL on.
var rawHandles = map[string]bool{"RawDB": true, "ReadOnlyDB": true, "Execable": true, "AcquireConn": true, "Internals": true}

// statsHooks are the WhatsApp connector client's methods for the stats tap behind connector.NewMC (mclient.go), with
// why each is never called. A tap is handed them; the Dangerous* rule cannot see MSend's use of DangerousInternals.
var statsHooks = map[string]string{
	"MSend": `MSend sends "w:stats" IQs through DangerousInternals, a ban risk: never call it`,
	"MSave": "MSave is the connector's stats hook, which writes the tap's data into the login: never call it",
}

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		if !scope.Under(pass.Pkg.Path(), networks) {
			checkImports(pass, file)
		}
		ast.Inspect(file, func(node ast.Node) bool {
			if ident, ok := node.(*ast.Ident); ok {
				checkUse(pass, ident)
			}
			return true
		})
	}
	return nil, nil
}

func checkImports(pass *analysis.Pass, file *ast.File) {
	for _, spec := range file.Imports {
		path, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			continue
		}
		for _, client := range protocolClients {
			if strings.HasPrefix(path, client) {
				pass.Reportf(spec.Pos(), "%s is a protocol client: only core/networks imports it", path)
			}
		}
	}
}

func checkUse(pass *analysis.Pass, ident *ast.Ident) {
	obj := pass.TypesInfo.Uses[ident]
	if obj == nil || obj.Pkg() == nil {
		return
	}
	path := obj.Pkg().Path()
	switch {
	case isUpstream(path) && strings.HasPrefix(obj.Name(), "Dangerous"):
		pass.Reportf(ident.Pos(), "%s is upstream's escape hatch: use the framework as designed, or fix it upstream", obj.Name())
	case path == dbutil && rawHandles[obj.Name()]:
		pass.Reportf(ident.Pos(), "%s hands out a raw upstream database handle: its tables are upstream's", obj.Name())
	case path == dbutil && takesQuery(obj):
		pass.Reportf(ident.Pos(), "%s runs SQL on an upstream database: its tables are upstream's", obj.Name())
	case path == newmc.Connector && statsHooks[obj.Name()] != "" && isMethod(obj):
		pass.Reportf(ident.Pos(), "%s", statsHooks[obj.Name()])
	}
}

// isMethod reports whether obj is a method, of a type or of an interface.
func isMethod(obj types.Object) bool {
	fn, ok := obj.(*types.Func)
	return ok && fn.Signature().Recv() != nil
}

func isUpstream(path string) bool {
	for _, root := range upstreams {
		if path == root || strings.HasPrefix(path, root+"/") {
			return true
		}
	}
	return false
}

// takesQuery reports whether obj is a function or method with a string parameter named query.
func takesQuery(obj types.Object) bool {
	fn, ok := obj.(*types.Func)
	if !ok {
		return false
	}
	params := fn.Signature().Params()
	for i := range params.Len() {
		param := params.At(i)
		if param.Name() == "query" && types.Identical(param.Type(), types.Typ[types.String]) {
			return true
		}
	}
	return false
}
