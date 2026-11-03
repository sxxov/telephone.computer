// Package scope answers where the code an analyzer or audit metric sees lives: which package, whether it is generated
// or a boundary, and whether a file is a test.
package scope

import (
	"go/ast"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
)

// Root is the import path of the v3 workspace's top level; every v3 module sits under it.
const Root = "telephone.computer"

// Connect is the import path of Connect's Go runtime, which serves and calls the server API.
const Connect = "connectrpc.com/connect"

// Under reports whether pkgPath is one of roots or a package inside one of them. An external test package
// (path_test) belongs to the package it tests.
func Under(pkgPath string, roots ...string) bool {
	path := strings.TrimSuffix(pkgPath, "_test")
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

// Product reports whether the pass is over product code: the core, the server or the shared module.
func Product(pass *analysis.Pass) bool {
	return Under(pass.Pkg.Path(), Root+"/core", Root+"/server", Root+"/shared")
}

// Boundaries are the packages that validate what enters: the Connect interceptor, the store webhooks' decoders, the
// Matrix side, and generated code (RFC 8.3).
var Boundaries = []string{Root + "/server/api", Root + "/server/billing", Root + "/core/bridge", Root + "/shared/gen"}

// Harness are the test harness's packages: the template database files, the strict HTTP stub with its cassettes, and
// the captured log with the content sentinel (the fake clock is the standard library's testing/synctest). They alone
// hold the tests' shared helpers, and they decode their own fixture files, which is where those enter.
var Harness = []string{Root + "/shared/sqlitetest", Root + "/shared/httpstub", Root + "/shared/logtest"}

// Generated reports whether pkgPath holds generated code: a package under Root with a gen element in its path, since
// generated code lives under gen/ and is never edited (RFC 8.1). Its types are the schema's or the database's.
func Generated(pkgPath string) bool {
	return Under(pkgPath, Root) && slices.Contains(strings.Split(strings.TrimSuffix(pkgPath, "_test"), "/"), "gen")
}
