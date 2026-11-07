// Package nodisk keeps the content path off the disk. Raw content never reaches disk (C21, RFC §7.4): server/ingest
// and server/llm hold it in memory alone, so outside tests they import only the packages that allowed lists, and call
// none of the functions in those packages that writers lists, which write a file for them. A package not on the list
// is refused whatever it would be used for, so os, syscall, golang.org/x/sys/unix, os/exec, runtime/debug and
// io/ioutil are refused by default, and with them os.NewFile and every write or system call they hold. A new need is a
// reviewed line in allowed. Tests are not judged: a test's files are its temporary folder's.
package nodisk

import (
	"go/ast"
	"slices"
	"strconv"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, outside tests of the content path, each import of a package that allowed does not list, and each
// use of a function that writers lists.
var Analyzer = &analysis.Analyzer{
	Name: "nodisk",
	Doc: "reports, in server/ingest and server/llm, which hold raw content in memory alone, an import of a package " +
		"they may not import and a call that writes a file",
	Run: run,
}

// allowed are the packages the content path may import: the standard library's that compute, encode, parse and talk
// over the network, and the module's that hold what they are given in memory. None of them writes a file, but by the
// functions in writers.
var allowed = []string{
	"bytes", "context", "embed", "encoding/base64", "encoding/json", "errors", "io", "maps", "math", "math/rand/v2",
	"mime/multipart", "net", "net/http", "net/textproto", "regexp", "slices", "sort", "strconv", "strings", "sync",
	"time", "time/tzdata", "unicode", "unicode/utf16", "unicode/utf8",
	scope.Root + "/server/ingest", scope.Root + "/server/llm", scope.Sensitive, scope.Root + "/shared/digest",
	scope.Root + "/shared/direct", scope.Root + "/shared/window",
}

// writers are the functions of allowed packages that write a file: a multipart form's parts past its memory bound go
// to temporary files, read by mime/multipart or by net/http's form parsing.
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
		for _, spec := range file.Imports {
			if path, err := strconv.Unquote(spec.Path.Value); err == nil && !slices.Contains(allowed, path) {
				pass.Reportf(spec.Path.Pos(), "%s is not on the content path's imports (nodisk): server/ingest and "+
					"server/llm hold raw content in memory alone, and import only what cannot write it to disk", path)
			}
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
