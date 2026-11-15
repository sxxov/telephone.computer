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
// them.
type connections []*types.Interface

// reached is the connections in the net that pkg reaches through its imports, or nil when it reaches none: each
// connection has a method that returns a net.Addr, so a package that reaches no net holds no connection.
//
// Loaded from export data, as the check loads a package's dependencies, a net that pkg reaches only through other
// packages holds just the objects they name, so it may lack one of the three; then no value pkg holds has that type.
// A concrete connection is found through an interface that a package loaded names. Those are the gap: a concrete
// type that implements only an interface nothing names, such as a *net.TCPListener with no net.Listener loaded, is
// not found. The content path reaches net/http, which names net.Conn and net.Listener, and each of net's concrete
// packet connections is a net.Conn too.
func reached(pkg *types.Package) connections {
	net := reach.Imported(pkg, "net")
	if net == nil {
		return nil
	}
	var conns connections
	for _, name := range []string{"Conn", "PacketConn", "Listener"} {
		if conn, ok := net.Scope().Lookup(name).(*types.TypeName); ok {
			conns = append(conns, conn.Type().Underlying().(*types.Interface))
		}
	}
	return conns
}

// reported reports node when it is a value of a connective type, once: a call is reported by its function, which
// names the dialer, unless that is no value (a conversion or a builtin); and what lies inside a reported value is
// not reported again.
func (conns connections) reported(pass *analysis.Pass, node ast.Node) bool {
	expr, ok := node.(ast.Expr)
	if !ok || !conns.value(pass.TypesInfo, expr) {
		return false
	}
	if call, ok := expr.(*ast.CallExpr); ok && conns.value(pass.TypesInfo, call.Fun) {
		return false
	}
	qualifier := func(pkg *types.Package) string { return pkg.Name() }
	pass.Reportf(expr.Pos(), "%s (%s) is a connection, holds one or returns one: the content path holds raw content "+
		"in memory alone, and sends it only in net/http's requests", types.ExprString(expr),
		types.TypeString(pass.TypesInfo.Types[expr].Type, qualifier))
	return true
}

// value reports whether expr is a value of a connective type.
func (conns connections) value(info *types.Info, expr ast.Expr) bool {
	tv, ok := info.Types[expr]
	return ok && tv.IsValue() && conns.connective(tv.Type, map[types.Type]bool{})
}

// connective reports whether a value of type t is a connection, or holds one through pointers, slices, arrays,
// channels and maps (scope.Elements), or is a function that returns a connective value; a tuple, a call's results or a
// comma-ok, is connective when one of its values is. Seen stops a function type that returns itself.
func (conns connections) connective(t types.Type, seen map[types.Type]bool) bool {
	if seen[t] {
		return false
	}
	seen[t] = true
	if tuple, ok := t.(*types.Tuple); ok {
		for v := range tuple.Variables() {
			if conns.connective(v.Type(), seen) {
				return true
			}
		}
		return false
	}
	for _, held := range scope.Elements(t) {
		if conns.connection(held) {
			return true
		}
		if sig, ok := held.Underlying().(*types.Signature); ok && conns.connective(sig.Results(), seen) {
			return true
		}
	}
	return false
}

// connection reports whether t, or a pointer to it, implements one of the connections, as a concrete connection such
// as *tls.Conn does, or a struct field that holds one by value, whose methods are its address's.
func (conns connections) connection(t types.Type) bool {
	candidates := []types.Type{t}
	if _, pointer := t.Underlying().(*types.Pointer); !pointer && !types.IsInterface(t) {
		candidates = append(candidates, types.NewPointer(t))
	}
	for _, candidate := range candidates {
		for _, conn := range conns {
			if types.Implements(candidate, conn) {
				return true
			}
		}
	}
	return false
}
