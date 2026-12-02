// Package disk keeps the content path off the disk and off any socket but net/http's requests. Raw content never
// reaches disk (C21, RFC §7.4): the content path (scope.ContentPath) holds it in memory alone. What it may import is
// depguard's content-path list in .golangci.yml (proposal 0013), whose packages write no file and open no socket but
// through the functions that refused lists; outside tests, the content path uses none of them. Nor does it use a
// connection, by its type, whichever package's function hands it over: a value that is, holds or returns a net.Conn,
// a net.PacketConn or a net.Listener, a transport's dialers among them. Tests are not judged: a test's files are its
// temporary folder's. Nor is shared/direct, outside the content path, which sets the one dialer of ours, the
// gateway's, on the transport it hands the content path.
package disk

import (
	"go/ast"
	"go/types"
	"slices"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/holds"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, outside tests of the content path, each use of a function that refused lists, and each value of
// a connective type.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "disk",
	Doc: "reports, in the content path, which holds raw content in memory alone, a use of a function that writes a " +
		"file or opens a socket, and a value that is, holds or returns a connection",
	Run: run,
})

// refused are the functions of the packages the content path may import that write a file or open a socket without
// handing it a connection, by names.FormatFull: a multipart form's parts past its memory bound go to temporary files,
// read by mime/multipart or by net/http's form parsing; net/textproto's Dial returns its own Conn, which is none of
// net's; and net/http's listeners, the package's and a server's, open a socket that is no request.
var refused = []string{
	"(*mime/multipart.Reader).ReadForm", "(*net/http.Request).ParseMultipartForm", "(*net/http.Request).FormFile",
	"(*net/http.Request).FormValue", "(*net/http.Request).PostFormValue", "net/textproto.Dial",
	"net/http.ListenAndServe", "net/http.ListenAndServeTLS", "net/http.Serve", "net/http.ServeTLS",
	"(*net/http.Server).ListenAndServe", "(*net/http.Server).ListenAndServeTLS", "(*net/http.Server).Serve",
	"(*net/http.Server).ServeTLS",
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.IsUnder(pass.Pkg.Path(), scope.ContentPath...) {
		return nil, nil
	}
	conns := findConnections(pass.Pkg)
	for _, file := range pass.Files {
		if scope.IsTestFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			ident, ok := node.(*ast.Ident)
			if !ok {
				return true
			}
			if name := names.FormatFull(pass.TypesInfo.Uses[ident]); slices.Contains(refused, name) {
				pass.Reportf(ident.Pos(), "%s writes a file or opens a socket: the content path holds raw content in "+
					"memory alone, and sends it only in net/http's requests", name)
			}
			return true
		})
		if conns != nil {
			ast.Inspect(file, func(node ast.Node) bool { return !conns.isReported(pass, node) })
		}
	}
	return nil, nil
}

// connections find net's connections, a net.Conn, a net.PacketConn or a net.Listener, by the net.Addr their methods
// name, in the types values hold.
type connections struct {
	// addr is net.Addr in the net the package a pass is over reaches.
	addr types.Type
	// held finds a connection a value is, holds through its elements, or returns, through named types too, but not
	// in a struct's fields: a struct is reported where its field is read, and *http.Transport, whose dialer fields
	// return a connection, is what the content path sends its requests with.
	held *holds.Finder
}

// findConnections finds the connections in the net that pkg reaches through its imports, or nil when that net holds
// no net.Addr. Loaded from export data, as the check loads a package's dependencies, a net that pkg reaches only
// through other packages holds just the objects they name, so it may lack net.Conn, net.PacketConn or net.Listener.
// It never lacks net.Addr while it holds a connection: each connection's methods name it, so a type that has them
// brings it.
func findConnections(pkg *types.Package) *connections {
	net := reach.FindImported(pkg, "net")
	if net == nil {
		return nil
	}
	addr, ok := net.Scope().Lookup("Addr").(*types.TypeName)
	if !ok {
		return nil
	}
	c := &connections{addr: addr.Type()}
	c.held = holds.New(c.isConnection, func(*types.Var) bool { return false }, holds.MatchEveryNamed).FollowResults()
	return c
}

// isReported reports node when it is a value of a connective type, once: a call is reported by its function, which
// names the dialer, unless that is no value (a conversion or a builtin); and what lies inside a reported value is
// not reported again.
func (c *connections) isReported(pass *analysis.Pass, node ast.Node) bool {
	expr, ok := node.(ast.Expr)
	if !ok || !c.isValue(pass.TypesInfo, expr) {
		return false
	}
	if call, ok := expr.(*ast.CallExpr); ok && c.isValue(pass.TypesInfo, call.Fun) {
		return false
	}
	qualifier := func(pkg *types.Package) string { return pkg.Name() }
	pass.Reportf(expr.Pos(), "%s (%s) is a connection, holds one or returns one: the content path holds raw content "+
		"in memory alone, and sends it only in net/http's requests", types.ExprString(expr),
		types.TypeString(pass.TypesInfo.Types[expr].Type, qualifier))
	return true
}

// isValue reports whether expr is a value of a connective type: a connection, a value that holds one or a function that
// returns one (held); a tuple, a call's results or a comma-ok, when one of its parts is.
func (c *connections) isValue(info *types.Info, expr ast.Expr) bool {
	tv, ok := info.Types[expr]
	return ok && tv.IsValue() && c.held.Find(tv.Type) != nil
}

// isConnection reports whether t, or a pointer to it, is a connection: it has a connection's LocalAddr() net.Addr, as
// net.Conn, net.PacketConn and each concrete connection such as *tls.Conn or *net.UDPConn do, or a listener's
// Addr() net.Addr. A pointer's methods count for a struct field that holds a connection by value.
func (c *connections) isConnection(t types.Type) bool {
	for _, name := range []string{"LocalAddr", "Addr"} {
		method, _, _ := types.LookupFieldOrMethod(t, true, nil, name)
		if method, ok := method.(*types.Func); ok {
			signature := method.Signature()
			if signature.Params().Len() == 0 && signature.Results().Len() == 1 &&
				types.Identical(signature.Results().At(0).Type(), c.addr) {
				return true
			}
		}
	}
	return false
}
