// Package nounsafe reports unsafe, C and reflection's ways past unexported fields in first-party code under server/ and
// shared/. With them, code reads a shared/sensitive value without RevealText or RevealMedia: reflect.NewAt over
// Value.UnsafePointer calls the hidden closure with no unsafe import at all, and C code reads any Go memory. Generated
// files (scope.GeneratedFile) are not first-party: protobuf's generated code imports unsafe. In the core, where no
// sensitive value lives, only C is reported, outside the packages scope.Cgo lets import it by proposal.
//
// In all product code it also reports what runs code no rule reads: a function declared without a body, whose code is
// assembly or, through //go:linkname, another package's, and any //go:linkname directive, which also binds a variable
// to another package's unexported state. Assembly reads any memory, a sensitive value's hidden content included, with
// no unsafe import, and a linkname reaches the runtime's internals, the environment it keeps among them. cgo's own
// _cgo_gotypes.go, which declares its calls into C so, is generated and not checked.
//
// A file that imports C reaches an analyzer as cmd/cgo's copy of it (scope.CgoCopy), which stands for the hand-written
// file: it is checked, and its import of C is reported as the blank import of unsafe that cgo turns it into.
package nounsafe

import (
	"go/ast"
	"go/types"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports importing unsafe or C, and using reflect.NewAt, Value.UnsafePointer or Value.UnsafeAddr, in
// hand-written code under server/ and shared/, and importing C in the core outside scope.Cgo; and in all hand-written
// product code, a function without a body and //go:linkname; tests included.
var Analyzer = &analysis.Analyzer{
	Name: "nounsafe",
	Doc: "reports unsafe, C and reflect's unsafe accessors under server/ and shared/, where they read sensitive " +
		"values, C in the core outside scope.Cgo, and functions without a body and //go:linkname in product code",
	Run: run,
}

// banned are reflect's functions and methods that hand out an address reflection may not otherwise use.
var banned = map[string]bool{
	"reflect.NewAt":                 true,
	"(reflect.Value).UnsafePointer": true,
	"(reflect.Value).UnsafeAddr":    true,
}

const why = "reaches past unexported fields, so it can read a shared/sensitive value"

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) {
		return nil, nil
	}
	checkBodyless(pass)
	switch {
	case scope.Under(pass.Pkg.Path(), scope.Root+"/server", scope.Root+"/shared"):
		checkSensitive(pass)
	case scope.Under(pass.Pkg.Path(), scope.Root+"/core") && !scope.Under(pass.Pkg.Path(), scope.Cgo...):
		checkCgo(pass)
	}
	return nil, nil
}

func checkSensitive(pass *analysis.Pass) {
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		for _, spec := range file.Imports {
			switch {
			case importsC(pass, file, spec):
				pass.Reportf(spec.Pos(), "imports C or unsafe, which %s", why)
			case importsUnsafe(spec):
				pass.Reportf(spec.Pos(), "imports unsafe, which %s", why)
			}
		}
		ast.Inspect(file, func(node ast.Node) bool {
			if ident, ok := node.(*ast.Ident); ok {
				if fn, ok := pass.TypesInfo.Uses[ident].(*types.Func); ok && banned[fn.FullName()] {
					pass.Reportf(ident.Pos(), "%s %s", fn.FullName(), why)
				}
			}
			return true
		})
	}
}

// checkBodyless reports each function declared without a body and each //go:linkname directive.
func checkBodyless(pass *analysis.Pass) {
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Body == nil {
				pass.Reportf(fn.Name.Pos(), "%s is declared without a body: its code is assembly or, through "+
					"//go:linkname, another package's, and no rule reads it", fn.Name.Name)
			}
		}
		for _, group := range file.Comments {
			for _, comment := range group.List {
				if fields := strings.Fields(comment.Text); len(fields) > 0 && fields[0] == "//go:linkname" {
					pass.Reportf(comment.Pos(), "//go:linkname binds to another package's unexported code or state, "+
						"past the rules its types enforce")
				}
			}
		}
	}
}

// checkCgo reports each file of a core package outside scope.Cgo that imports C, at the import.
func checkCgo(pass *analysis.Pass) {
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		for _, spec := range file.Imports {
			if importsC(pass, file, spec) {
				pass.Reportf(spec.Pos(), "imports C, which the core takes only by proposal, in a package scope.Cgo "+
					"names: C code reads any Go memory and links native code into both apps")
				break
			}
		}
	}
}

// importsUnsafe reports whether spec imports unsafe.
func importsUnsafe(spec *ast.ImportSpec) bool {
	path, err := strconv.Unquote(spec.Path.Value)
	return err == nil && path == "unsafe"
}

// importsC reports whether spec may be file's import of C: cgo's copy of the file (scope.CgoCopy) turns import "C"
// into a blank import of unsafe, which a blank import of unsafe written by hand looks like there.
func importsC(pass *analysis.Pass, file *ast.File, spec *ast.ImportSpec) bool {
	return importsUnsafe(spec) && spec.Name != nil && spec.Name.Name == "_" && scope.CgoCopy(pass, file)
}
