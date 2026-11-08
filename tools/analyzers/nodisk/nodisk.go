// Package nodisk keeps the content path off the disk. Raw content never reaches disk (C21, RFC §7.4): the content path
// (scope.ContentPath) holds it in memory alone. What it may import is depguard's content-path list in .golangci.yml
// (proposal 0013), whose packages write no file but through the functions that writers lists; outside tests, the
// content path uses none of them. Tests are not judged: a test's files are its temporary folder's.
package nodisk

import (
	"go/ast"
	"slices"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, outside tests of the content path, each use of a function that writers lists.
var Analyzer = &analysis.Analyzer{
	Name: "nodisk",
	Doc:  "reports, in the content path, which holds raw content in memory alone, a use of a function that writes a file",
	Run:  run,
}

// writers are the functions of the packages the content path may import that write a file: a multipart form's parts
// past its memory bound go to temporary files, read by mime/multipart or by net/http's form parsing.
var writers = []string{
	"(*mime/multipart.Reader).ReadForm", "(*net/http.Request).ParseMultipartForm", "(*net/http.Request).FormFile",
	"(*net/http.Request).FormValue", "(*net/http.Request).PostFormValue",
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
			if ident, ok := node.(*ast.Ident); ok && slices.Contains(writers, names.Full(pass.TypesInfo.Uses[ident])) {
				pass.Reportf(ident.Pos(), "%s writes to disk: the content path holds raw content in memory alone",
					names.Full(pass.TypesInfo.Uses[ident]))
			}
			return true
		})
	}
	return nil, nil
}
