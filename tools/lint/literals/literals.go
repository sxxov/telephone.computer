// Package literals counts literals that stand in for a generated or shared constant, outside generated code: a number
// converted to or compared with a generated enum, a string equal to a generated constant or enum value name (a
// procedure, a service, a route), a number of at least LimitFloor equal to a shared package's exported constant (a
// limit), and such a number equal to a bound a protovalidate rule states (a generated untyped constant, as
// UploadWindowRequest_MessagesMaxItems) where it stands for one. Each should name the constant instead, so a schema or
// limit change reaches it.
//
// A bound's value is often an everyday number (64, 1000), so a literal is taken for one only where a bound is used:
// compared with a value, or declared as a constant named for the bound's field (messagesMax = 500, for
// UploadWindowRequest_MessagesMaxItems). An argument (strconv's bit size 64, a test's timestamp of 1000) is not.
package literals

import (
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

// LimitFloor keeps everyday numbers out: a literal below it is not taken for a limit.
const LimitFloor = 64

// Analyzer reports literals of generated enums, strings and bounds, and of shared limits, in product code.
var Analyzer = scope.ConfineMetric(&analysis.Analyzer{
	Name: "literals",
	Doc:  "counts literals of generated enums, routes, procedures and bounds, and of shared limits, outside gen/",
	Run:  run,
})

type known struct {
	strings map[string]string  // value -> the constant that holds it
	numbers map[string]string  // exact value -> the shared constant that holds it
	bounds  map[string][]bound // exact value -> each generated bound that holds it, by name
}

// bound is a generated bound constant: its qualified name, and its field's name in lower case.
type bound struct{ name, field string }

func run(pass *analysis.Pass) (any, error) {
	if scope.IsGenerated(pass.Pkg.Path()) {
		return nil, nil
	}
	consts := collectKnownConstants(pass.Pkg)
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) {
			continue
		}
		imports := map[*ast.BasicLit]bool{}
		for _, spec := range file.Imports {
			imports[spec.Path] = true
		}
		judged := map[*ast.BasicLit]bool{}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.BasicLit:
				if !imports[node] && !judged[node] {
					checkLiteral(pass, node, consts, nil)
				}
			case *ast.CallExpr:
				if len(node.Args) == 1 && isEnum(pass.TypesInfo.Types[node.Fun]) && isLiteral(node.Args[0]) {
					pass.Reportf(node.Pos(), "converts a literal to a generated enum: name its value")
				}
			case *ast.BinaryExpr:
				if !isComparison(node.Op) {
					break
				}
				if isEnumAgainstLiteral(pass, node.X, node.Y) || isEnumAgainstLiteral(pass, node.Y, node.X) {
					pass.Reportf(node.Pos(), "compares a generated enum with a literal: name its value")
				}
				for _, operand := range []ast.Expr{node.X, node.Y} {
					if lit := findIntLiteral(operand); lit != nil {
						judged[lit] = true
						checkLiteral(pass, lit, consts, func(bound) bool { return true })
					}
				}
			case *ast.ValueSpec:
				for i, name := range node.Names {
					if c, ok := pass.TypesInfo.Defs[name].(*types.Const); ok && i < len(node.Values) {
						if lit := findIntLiteral(node.Values[i]); lit != nil {
							judged[lit] = true
							named := strings.ToLower(c.Name())
							checkLiteral(pass, lit, consts, func(b bound) bool { return strings.Contains(named, b.field) })
						}
					}
				}
			case *ast.Field:
				return false // a struct tag is not a value
			}
			return true
		})
	}
	return nil, nil
}

// checkLiteral reports lit if it spells a generated string, a shared limit, or a generated bound it stands for where
// it is used: stands says which bounds it may stand for there, and nil says none.
func checkLiteral(pass *analysis.Pass, lit *ast.BasicLit, consts known, stands func(bound) bool) {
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
	if n, ok := constant.Int64Val(value); !ok || n < LimitFloor {
		return
	}
	var names []string
	if name, ok := consts.numbers[value.ExactString()]; ok {
		names = append(names, name)
	}
	for _, b := range consts.bounds[value.ExactString()] {
		if stands != nil && stands(b) {
			names = append(names, b.name)
		}
	}
	if len(names) > 0 {
		pass.Reportf(lit.Pos(), "spells out %s: name the limit", strings.Join(names, " or "))
	}
}

// collectKnownConstants gathers the constants of the generated and shared packages pkg imports.
func collectKnownConstants(pkg *types.Package) known {
	consts := known{strings: map[string]string{}, numbers: map[string]string{}, bounds: map[string][]bound{}}
	for _, imported := range pkg.Imports() {
		path := imported.Path()
		generated, shared := scope.IsGenerated(path), scope.IsUnder(path, scope.Shared)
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
			// A generated bound is untyped, as an enum's value never is.
			case generated && c.Type() == types.Typ[types.UntypedInt]:
				value := c.Val().ExactString()
				consts.bounds[value] = append(consts.bounds[value], bound{qualified, findBoundField(name)})
			case shared && !generated && c.Val().Kind() == constant.Int:
				consts.numbers[c.Val().ExactString()] = qualified
			}
		}
	}
	for _, bounds := range consts.bounds {
		slices.SortFunc(bounds, func(a, b bound) int { return strings.Compare(a.name, b.name) })
	}
	return consts
}

// boundRules are the rules' names in a bound's (tools/cmd/codegen's bounds.go), longest first where one ends another.
var boundRules = []string{"LenBytes", "MinBytes", "MaxBytes", "MinItems", "MaxItems", "MinLen", "MaxLen", "Len",
	"Gte", "Lte", "Gt", "Lt"}

// findBoundField returns the field a bound constant names, in lower case: UploadWindowRequest_MessagesMaxItems's is
// messages, and SpaceServiceInviteRequest_EmailsItemsMaxLen's (a rule on its items) is emails.
func findBoundField(name string) string {
	field := name[strings.LastIndex(name, "_")+1:]
	for _, rule := range boundRules {
		if trimmed, ok := strings.CutSuffix(field, rule); ok {
			field = strings.TrimSuffix(trimmed, "Items")
			break
		}
	}
	return strings.ToLower(field)
}

func isComparison(op token.Token) bool {
	return op == token.EQL || op == token.NEQ || op == token.LSS || op == token.LEQ || op == token.GTR || op == token.GEQ
}

func isEnumAgainstLiteral(pass *analysis.Pass, enum, other ast.Expr) bool {
	return isEnumType(pass.TypesInfo.TypeOf(enum)) && isLiteral(other)
}

func isLiteral(expr ast.Expr) bool { return findIntLiteral(expr) != nil }

// findIntLiteral returns expr if it is an integer literal, else nil.
func findIntLiteral(expr ast.Expr) *ast.BasicLit {
	if lit, ok := ast.Unparen(expr).(*ast.BasicLit); ok && lit.Kind == token.INT {
		return lit
	}
	return nil
}

func isEnum(tv types.TypeAndValue) bool { return tv.IsType() && isEnumType(tv.Type) }

// isEnumType reports whether typ is a generated named integer type: a protobuf enum.
func isEnumType(typ types.Type) bool {
	named, ok := types.Unalias(typ).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || !scope.IsGenerated(named.Obj().Pkg().Path()) {
		return false
	}
	basic, ok := named.Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsInteger != 0
}
