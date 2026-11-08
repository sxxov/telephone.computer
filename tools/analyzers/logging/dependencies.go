package logging

import (
	"go/ast"
	"go/types"
	"strings"

	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// What the logger is, and the dependencies it goes to none of, which would log text of their own.

// dependency reports whether pkgPath is a package of a module outside the repository and the standard library, whose
// import paths start with a domain.
func dependency(pkgPath string) bool {
	first, _, _ := strings.Cut(pkgPath, "/")
	return strings.Contains(first, ".") && !scope.Under(pkgPath, scope.Root)
}

// madeByLogging reports whether expr is what a function of shared/logging returns.
func (c *checker) madeByLogging(expr ast.Expr) bool {
	call, ok := ast.Unparen(expr).(*ast.CallExpr)
	if !ok {
		return false
	}
	fn, ok := typeutil.Callee(c.pass.TypesInfo, call).(*types.Func)
	return ok && fn.Pkg() != nil && fn.Pkg().Path() == loggingPath
}

// loggerType reports whether a value of type t logs: a *slog.Logger, a *log.Logger or a slog.Handler.
func (c *checker) loggerType(t types.Type) bool {
	if t == nil {
		return false
	}
	if _, basic := t.Underlying().(*types.Basic); basic {
		return false
	}
	return is(t, slogPath, "Logger") || is(t, "log", "Logger") || c.handler != nil && types.Implements(t, c.handler)
}

// dependencyField returns the package and name of the field sel selects when a dependency declares it, or "".
func (c *checker) dependencyField(sel *ast.SelectorExpr) string {
	selection := c.pass.TypesInfo.Selections[sel]
	if selection == nil || selection.Kind() != types.FieldVal {
		return ""
	}
	v := selection.Obj().(*types.Var)
	if v.Pkg() == nil || !dependency(v.Pkg().Path()) {
		return ""
	}
	return v.Pkg().Path() + "." + v.Name()
}
