// Package literals counts literals that stand in for a generated or shared constant, outside generated code: a number
// converted to or compared with a generated enum, a string equal to a generated constant or enum value name (a
// procedure, a service, a route), and a number of at least LimitFloor equal to a shared package's exported constant
// (a limit). Each should name the constant instead, so a schema or limit change reaches it.
package literals

import (
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// LimitFloor keeps everyday numbers out: a literal below it is not taken for a limit.
const LimitFloor = 64

// Analyzer reports literals of generated enums, generated strings and shared limits in product code.
var Analyzer = &analysis.Analyzer{
	Name: "literals",
	Doc:  "counts literals of generated enums, routes and procedures, and of shared limits, outside gen/",
	Run:  run,
}

type known struct {
	strings map[string]string // value -> the constant that holds it
	numbers map[string]string // exact value -> the shared constant that holds it
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) || scope.Generated(pass.Pkg.Path()) {
		return nil, nil
	}
	consts := collect(pass.Pkg)
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) {
			continue
		}
		imports := map[*ast.BasicLit]bool{}
		for _, spec := range file.Imports {
			imports[spec.Path] = true
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.BasicLit:
				if !imports[node] {
					checkLiteral(pass, node, consts)
				}
			case *ast.CallExpr:
				if len(node.Args) == 1 && isEnum(pass.TypesInfo.Types[node.Fun]) && isLiteral(node.Args[0]) {
					pass.Reportf(node.Pos(), "converts a literal to a generated enum: name its value")
				}
			case *ast.BinaryExpr:
				if comparison(node.Op) && (enumAgainstLiteral(pass, node.X, node.Y) || enumAgainstLiteral(pass, node.Y, node.X)) {
					pass.Reportf(node.Pos(), "compares a generated enum with a literal: name its value")
				}
			case *ast.Field:
				return false // a struct tag is not a value
			}
			return true
		})
	}
	return nil, nil
}

func checkLiteral(pass *analysis.Pass, lit *ast.BasicLit, consts known) {
	if lit.Kind == token.STRING {
		value, err := strconv.Unquote(lit.Value)
		if name, ok := consts.strings[value]; err == nil && value != "" && ok {
			pass.Reportf(lit.Pos(), "spells out %s: name the generated constant", name)
		}
		return
	}
	if lit.Kind != token.INT {
		return
	}
	value := constant.MakeFromLiteral(lit.Value, lit.Kind, 0)
	if n, ok := constant.Int64Val(value); ok && n >= LimitFloor {
		if name, ok := consts.numbers[value.ExactString()]; ok {
			pass.Reportf(lit.Pos(), "spells out %s: name the shared limit", name)
		}
	}
}

// collect gathers the constants of the generated and shared packages pkg imports.
func collect(pkg *types.Package) known {
	consts := known{strings: map[string]string{}, numbers: map[string]string{}}
	for _, imported := range pkg.Imports() {
		path := imported.Path()
		generated, shared := scope.Generated(path), scope.Under(path, scope.Root+"/shared")
		if !generated && !shared {
			continue
		}
		for _, name := range imported.Scope().Names() {
			c, ok := imported.Scope().Lookup(name).(*types.Const)
			if !ok || !c.Exported() {
				continue
			}
			qualified := imported.Name() + "." + name
			switch {
			case generated && c.Val().Kind() == constant.String:
				consts.strings[constant.StringVal(c.Val())] = qualified
			case generated && isEnumType(c.Type()):
				typeName := c.Type().(*types.Named).Obj().Name()
				consts.strings[strings.TrimPrefix(name, typeName+"_")] = qualified
			case shared && !generated && c.Val().Kind() == constant.Int:
				consts.numbers[c.Val().ExactString()] = qualified
			}
		}
	}
	return consts
}

func comparison(op token.Token) bool {
	return op == token.EQL || op == token.NEQ || op == token.LSS || op == token.LEQ || op == token.GTR || op == token.GEQ
}

func enumAgainstLiteral(pass *analysis.Pass, enum, other ast.Expr) bool {
	return isEnumType(pass.TypesInfo.TypeOf(enum)) && isLiteral(other)
}

func isLiteral(expr ast.Expr) bool {
	lit, ok := ast.Unparen(expr).(*ast.BasicLit)
	return ok && lit.Kind == token.INT
}

func isEnum(tv types.TypeAndValue) bool { return tv.IsType() && isEnumType(tv.Type) }

// isEnumType reports whether typ is a generated named integer type: a protobuf enum.
func isEnumType(typ types.Type) bool {
	named, ok := types.Unalias(typ).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || !scope.Generated(named.Obj().Pkg().Path()) {
		return false
	}
	basic, ok := named.Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsInteger != 0
}
