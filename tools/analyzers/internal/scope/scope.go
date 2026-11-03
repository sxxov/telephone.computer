// Package scope answers where the code an analyzer sees lives: which package, and whether a file is a test.
package scope

import (
	"go/ast"
	"strings"

	"golang.org/x/tools/go/analysis"
)

// Root is the import path of the v3 workspace's top level; every v3 module sits under it.
const Root = "telephone.computer"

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
