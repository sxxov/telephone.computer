// Package guardedtable reports SQL that names space_members or space_assignments outside server/authz, the one door of
// Space authorization (RFC §7.6). The queries that read those tables are server/authz's own, generated into its
// internal/gen, and tools/authzcheck asks SQLite what each other query of control.db reads. A string in other product
// code that names either is SQL that the check never sees: it could read them past the door. Generated code, tests and
// the harness that serves them are left out, since sqlc's generated writes name the tables, and a test decides nothing
// that ships.
package guardedtable

import (
	"go/ast"
	"go/constant"
	"regexp"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports a string constant naming a guarded table in product code outside server/authz.
var Analyzer = &analysis.Analyzer{
	Name: "guardedtable",
	Doc: "reports SQL naming space_members or space_assignments outside server/authz: decide through authz.Check, " +
		"and write through a query in control.db's queries.sql",
	Run: run,
}

// Door is the one package that reads the guarded tables.
const Door = scope.Root + "/server/authz"

// Tables are the tables only the door reads.
var Tables = []string{"space_members", "space_assignments"}

// Named matches a guarded table's name in SQL, in any case, as SQLite reads a name.
var Named = regexp.MustCompile(`(?i)\b(` + strings.Join(Tables, "|") + `)\b`)

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) || scope.Under(pass.Pkg.Path(), Door) || scope.Under(pass.Pkg.Path(), scope.Harness...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if !scope.CodeFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			expr, ok := node.(ast.Expr)
			if !ok {
				return true
			}
			value := pass.TypesInfo.Types[expr].Value
			if value == nil || value.Kind() != constant.String {
				return true
			}
			switch expr.(type) {
			case *ast.Ident, *ast.SelectorExpr: // a named constant is judged where it is declared
				return false
			}
			if table := Named.FindString(constant.StringVal(value)); table != "" {
				pass.Reportf(expr.Pos(), "SQL naming %s, which only server/authz reads: decide through authz.Check, and "+
					"write through a query in control.db's queries.sql", table)
			}
			return false // a constant's parts are judged with it
		})
	}
	return nil, nil
}
