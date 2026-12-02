package logging

import (
	"go/ast"
	"go/types"
	"strings"

	"telephone.computer/tools/internal/scope"
)

// What the logger is, and the dependencies it goes to none of, which would log text of their own.

// isDependency reports whether pkgPath is a package of a module outside the repository and the standard library, whose
// import paths start with a domain.
func isDependency(pkgPath string) bool {
	first, _, _ := strings.Cut(pkgPath, "/")
	return strings.Contains(first, ".") && !scope.IsUnder(pkgPath, scope.Root)
}

// findDependencyField returns the package and name of the field sel selects when a dependency declares it, or "".
func (c *checker) findDependencyField(sel *ast.SelectorExpr) string {
	selection := c.pass.TypesInfo.Selections[sel]
	if selection == nil || selection.Kind() != types.FieldVal {
		return ""
	}
	v := selection.Obj().(*types.Var)
	if v.Pkg() == nil || !isDependency(v.Pkg().Path()) {
		return ""
	}
	return v.Pkg().Path() + "." + v.Name()
}
