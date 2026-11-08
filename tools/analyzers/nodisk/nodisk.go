// Package nodisk keeps the content path off the disk and off any socket but net/http's requests. Raw content never
// reaches disk (C21, RFC §7.4): the content path (scope.ContentPath) holds it in memory alone. What it may import is
// depguard's content-path list in .golangci.yml (proposal 0013), whose packages write no file and open no socket but
// through the functions and fields that refused lists; outside tests, the content path uses none of them. Tests are
// not judged: a test's files are its temporary folder's. Nor is shared/direct, outside the content path, which sets the
// one dialer of ours, the gateway's, on the transport it hands the content path.
package nodisk

import (
	"go/ast"
	"slices"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, outside tests of the content path, each use of a function or a field that refused lists.
var Analyzer = &analysis.Analyzer{
	Name: "nodisk",
	Doc: "reports, in the content path, which holds raw content in memory alone, a use of a function or a field that " +
		"writes a file or opens a socket",
	Run: run,
}

// refused are the functions and fields of the packages the content path may import that write a file or open a
// socket, by names.Full: a multipart form's parts past its memory bound go to temporary files, read by mime/multipart
// or by net/http's form parsing; net/textproto's Dial and a transport's dialers dial any network, a field called, taken
// or set, through a pointer or a struct that embeds a transport alike; and net/http's listeners, the package's and a
// server's, open a socket that is no request.
var refused = []string{
	"(*mime/multipart.Reader).ReadForm", "(*net/http.Request).ParseMultipartForm", "(*net/http.Request).FormFile",
	"(*net/http.Request).FormValue", "(*net/http.Request).PostFormValue", "net/textproto.Dial",
	"net/http.ListenAndServe", "net/http.ListenAndServeTLS", "net/http.Serve", "net/http.ServeTLS",
	"(*net/http.Server).ListenAndServe", "(*net/http.Server).ListenAndServeTLS", "(*net/http.Server).Serve",
	"(*net/http.Server).ServeTLS", "net/http.Transport.Dial", "net/http.Transport.DialContext",
	"net/http.Transport.DialTLS", "net/http.Transport.DialTLSContext",
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Under(pass.Pkg.Path(), scope.ContentPath...) {
		return nil, nil
	}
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
	}
	return nil, nil
}
