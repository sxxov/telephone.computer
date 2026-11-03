// Package nounsafe reports unsafe, C and reflection's ways past unexported fields in first-party code under server/ and
// shared/. With them, code reads a shared/sensitive value without RevealText or RevealMedia: reflect.NewAt over
// Value.UnsafePointer calls the hidden closure with no unsafe import at all, and C code reads any Go memory. Generated
// files (scope.GeneratedFile) are not first-party: protobuf's generated code imports unsafe. In the core, where no
// sensitive value lives, only C is reported, outside the packages scope.Cgo lets import it by proposal.
//
// A file that imports C reaches an analyzer as cmd/cgo's copy of it (scope.CgoCopy), which stands for the hand-written
// file: it is checked, and its import of C is reported as the blank import of unsafe that cgo turns it into.
package nounsafe

import (
	"go/ast"
	"go/types"
	"strconv"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports importing unsafe or C, and using reflect.NewAt, Value.UnsafePointer or Value.UnsafeAddr, in
// hand-written code under server/ and shared/, and importing C in the core outside scope.Cgo; tests included.
var Analyzer = &analysis.Analyzer{
	Name: "nounsafe",
	Doc: "reports unsafe, C and reflect's unsafe accessors under server/ and shared/, where they read sensitive " +
		"values, and C in the core outside scope.Cgo",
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
		cgo := scope.CgoCopy(pass, file)
		for _, spec := range file.Imports {
			if path, err := strconv.Unquote(spec.Path.Value); err != nil || path != "unsafe" {
				continue
			}
			if cgo && spec.Name != nil && spec.Name.Name == "_" { // import "C", or a blank import of unsafe
				pass.Reportf(spec.Pos(), "imports C or unsafe, which %s", why)
			} else {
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

// checkCgo reports each file of a core package outside scope.Cgo that imports C, at the import.
func checkCgo(pass *analysis.Pass) {
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) || !scope.CgoCopy(pass, file) {
			continue
		}
		for _, spec := range file.Imports {
			if path, err := strconv.Unquote(spec.Path.Value); err == nil && path == "unsafe" && spec.Name != nil &&
				spec.Name.Name == "_" {
				pass.Reportf(spec.Pos(), "imports C, which the core takes only by proposal, in a package scope.Cgo "+
					"names: C code reads any Go memory and links native code into both apps")
				break
			}
		}
	}
}
