// Package nodisk keeps the content path off the disk and off any socket but net/http's requests. Raw content never
// reaches disk (C21, RFC §7.4): the content path (scope.ContentPath) holds it in memory alone. What it may import is
// depguard's content-path list in .golangci.yml (proposal 0013), whose packages write no file and open no socket but
// through the functions that refused lists; outside tests, the content path uses none of them. Nor does it use a
// connection, by its type, whichever package's function hands it over: a value that is, holds or returns a net.Conn,
// a net.PacketConn or a net.Listener, a transport's dialers among them. Tests are not judged: a test's files are its
// temporary folder's. Nor is shared/direct, outside the content path, which sets the one dialer of ours, the
// gateway's, on the transport it hands the content path.
package nodisk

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
var Analyzer = &analysis.Analyzer{
	Name: "nodisk",
	Doc: "reports, in the content path, which holds raw content in memory alone, a use of a function that writes a " +
		"file or opens a socket, and a value that is, holds or returns a connection",
	Run: run,
}

// refused are the functions of the packages the content path may import that write a file or open a socket without
// handing it a connection, by names.Full: a multipart form's parts past its memory bound go to temporary files, read
// by mime/multipart or by net/http's form parsing; net/textproto's Dial returns its own Conn, which is none of net's;
// and net/http's listeners, the package's and a server's, open a socket that is no request.
var refused = []string{
	"(*mime/multipart.Reader).ReadForm", "(*net/http.Request).ParseMultipartForm", "(*net/http.Request).FormFile",
	"(*net/http.Request).FormValue", "(*net/http.Request).PostFormValue", "net/textproto.Dial",
	"net/http.ListenAndServe", "net/http.ListenAndServeTLS", "net/http.Serve", "net/http.ServeTLS",
	"(*net/http.Server).ListenAndServe", "(*net/http.Server).ListenAndServeTLS", "(*net/http.Server).Serve",
	"(*net/http.Server).ServeTLS",
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Under(pass.Pkg.Path(), scope.ContentPath...) {
		return nil, nil
	}
	conns := reached(pass.Pkg)
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			ident, ok := node.(*ast.Ident)
			if !ok {
				return true
			}
			if name := names.Full(pass.TypesInfo.Uses[ident]); slices.Contains(refused, name) {
				pass.Reportf(ident.Pos(), "%s writes a file or opens a socket: the content path holds raw content in "+
					"memory alone, and sends it only in net/http's requests", name)
			}
			return true
		})
		if conns != nil {
			ast.Inspect(file, func(node ast.Node) bool { return !conns.reported(pass, node) })
		}
	}
	return nil, nil
}

// connections are net's connections, net.Conn, net.PacketConn and net.Listener, as the package a pass is over reaches
// them, and what finds them in the types values hold.
type connections struct {
	conns []*types.Interface
	// held finds a connection a value is, holds through its elements, or returns, through named types too, but not
	// in a struct's fields: a struct is reported where its field is read, and *http.Transport, whose dialer fields
	// return a connection, is what the content path sends its requests with.
	held *holds.Finder
}

// reached is the connections in the net that pkg reaches through its imports, or nil when it reaches none: each
// connection has a method that returns a net.Addr, so a package that reaches no net holds no connection.
//
// Loaded from export data, as the check loads a package's dependencies, a net that pkg reaches only through other
// packages holds just the objects they name, so it may lack one of the three; then no value pkg holds has that type.
// A concrete connection is found through an interface that a package loaded names. Those are the gap: a concrete
// type that implements only an interface nothing names, such as a *net.TCPListener with no net.Listener loaded, is
// not found. The content path reaches net/http, which names net.Conn and net.Listener, and each of net's concrete
// packet connections is a net.Conn too.
func reached(pkg *types.Package) *connections {
	net := reach.Imported(pkg, "net")
	if net == nil {
		return nil
	}
	c := &connections{}
	for _, name := range []string{"Conn", "PacketConn", "Listener"} {
		if conn, ok := net.Scope().Lookup(name).(*types.TypeName); ok {
			c.conns = append(c.conns, conn.Type().Underlying().(*types.Interface))
		}
	}
	c.held = holds.New(c.connection, func(*types.Var) bool { return false }, holds.Through).Returning()
	return c
}

// reported reports node when it is a value of a connective type, once: a call is reported by its function, which
// names the dialer, unless that is no value (a conversion or a builtin); and what lies inside a reported value is
// not reported again.
func (c *connections) reported(pass *analysis.Pass, node ast.Node) bool {
	expr, ok := node.(ast.Expr)
	if !ok || !c.value(pass.TypesInfo, expr) {
		return false
	}
	if call, ok := expr.(*ast.CallExpr); ok && c.value(pass.TypesInfo, call.Fun) {
		return false
	}
	qualifier := func(pkg *types.Package) string { return pkg.Name() }
	pass.Reportf(expr.Pos(), "%s (%s) is a connection, holds one or returns one: the content path holds raw content "+
		"in memory alone, and sends it only in net/http's requests", types.ExprString(expr),
		types.TypeString(pass.TypesInfo.Types[expr].Type, qualifier))
	return true
}

// value reports whether expr is a value of a connective type: a connection, a value that holds one or a function that
// returns one (held); a tuple, a call's results or a comma-ok, when one of its parts is.
func (c *connections) value(info *types.Info, expr ast.Expr) bool {
	tv, ok := info.Types[expr]
	return ok && tv.IsValue() && c.held.In(tv.Type) != nil
}

// connection reports whether t, or a pointer to it, implements one of the connections, as a concrete connection such
// as *tls.Conn does, or a struct field that holds one by value, whose methods are its address's.
func (c *connections) connection(t types.Type) bool {
	candidates := []types.Type{t}
	if _, pointer := t.Underlying().(*types.Pointer); !pointer && !types.IsInterface(t) {
		candidates = append(candidates, types.NewPointer(t))
	}
	for _, candidate := range candidates {
		for _, conn := range c.conns {
			if types.Implements(candidate, conn) {
				return true
			}
		}
	}
	return false
}
