// Package nodisk keeps the content path off the disk and off any socket but net/http's requests. Raw content never
// reaches disk (C21, RFC §7.4): the content path (scope.ContentPath) holds it in memory alone. What it may import is
// depguard's content-path list in .golangci.yml (proposal 0013), whose packages write no file and open no socket but
// through the functions that refused lists and net/http.Transport's dialers; outside tests, the content path uses none
// of them. Tests are not judged: a test's files are its temporary folder's. Nor is shared/direct, outside the content
// path, which sets the one dialer of ours, the gateway's, on the transport it hands the content path.
package nodisk

import (
	"go/ast"
	"go/types"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, outside tests of the content path, each use of a function that refused lists or of a transport's
// dialer.
var Analyzer = &analysis.Analyzer{
	Name: "nodisk",
	Doc: "reports, in the content path, which holds raw content in memory alone, a use of a function or a field that " +
		"writes a file or opens a socket",
	Run: run,
}

// refused are the functions of the packages the content path may import that write a file or open a socket: a
// multipart form's parts past its memory bound go to temporary files, read by mime/multipart or by net/http's form
// parsing; net/textproto dials any network; and net/http's listeners, the package's and a server's, open a socket that
// is no request.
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
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			ident, ok := node.(*ast.Ident)
			if !ok {
				return true
			}
			name := names.Full(pass.TypesInfo.Uses[ident])
			if !slices.Contains(refused, name) {
				name = dialer(pass.TypesInfo.Uses[ident])
			}
			if name != "" {
				pass.Reportf(ident.Pos(), "%s writes a file or opens a socket: the content path holds raw content in "+
					"memory alone, and sends it only in net/http's requests", name)
			}
			return true
		})
	}
	return nil, nil
}

// dialer is the full name of obj when it is one of net/http.Transport's fields that dial (Dial, DialContext, DialTLS
// and DialTLSContext), however a selection or a composite literal's key names it, through a pointer or a struct that
// embeds a transport alike, or "". Who calls, takes or sets one opens a socket of any network, past the requests.
func dialer(obj types.Object) string {
	field, ok := obj.(*types.Var)
	if !ok || !field.IsField() || !strings.HasPrefix(field.Name(), "Dial") || field.Pkg() == nil ||
		field.Pkg().Path() != "net/http" {
		return ""
	}
	transport, ok := field.Pkg().Scope().Lookup("Transport").(*types.TypeName)
	if !ok {
		return ""
	}
	fields, ok := transport.Type().Underlying().(*types.Struct)
	if !ok {
		return ""
	}
	for i := range fields.NumFields() {
		if fields.Field(i) == field {
			return names.Full(transport) + "." + field.Name()
		}
	}
	return ""
}
