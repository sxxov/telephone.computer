// Package layout holds the arch tests of where code goes (proposal 0029): beside code sit only unit tests of one of
// its files, shared/ holds only what the core and the server both import, and every service of schema/ is mounted
// once. Each rule is a file of tests with its fixtures; this file is the walk of the tree they share. A finding fails
// its test: a rule lands with the tree it judges clean. To add a rule: the add-tool-test recipe.
package layout

import (
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path"
	"strconv"
	"strings"

	"telephone.computer/tools/internal/scope"
)

// sides are the product modules' folders, whose Go these rules place: the core, the server, and what the two share.
var sides = scope.ProductFolders

// A goFile is one Go file of the tree: its slash-separated path from the repository's root, and its syntax.
type goFile struct {
	path   string
	syntax *ast.File
}

func (f goFile) isTest() bool { return strings.HasSuffix(f.path, "_test.go") }

// listImports returns the paths f imports.
func (f goFile) listImports() []string {
	var paths []string
	for _, spec := range f.syntax.Imports {
		if p, err := strconv.Unquote(spec.Path.Value); err == nil {
			paths = append(paths, p)
		}
	}
	return paths
}

// readGoFiles parses every Go file under sides in fsys that the go command builds: none in testdata, and none whose
// name, or a folder's on its path, starts with a dot or an underscore. It reads imports only, all these rules need.
func readGoFiles(fsys fs.FS) ([]goFile, error) {
	fset := token.NewFileSet()
	var files []goFile
	for _, side := range sides {
		err := fs.WalkDir(fsys, side, func(name string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if entry.IsDir() {
				if base := entry.Name(); name != side && (base == "testdata" || base[0] == '.' || base[0] == '_') {
					return fs.SkipDir
				}
				return nil
			}
			if base := entry.Name(); path.Ext(name) != ".go" || base[0] == '.' || base[0] == '_' {
				return nil
			}
			src, err := fs.ReadFile(fsys, name)
			if err != nil {
				return err
			}
			syntax, err := parser.ParseFile(fset, name, src, parser.ImportsOnly)
			if err != nil {
				return err
			}
			files = append(files, goFile{path: name, syntax: syntax})
			return nil
		})
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
	}
	return files, nil
}
