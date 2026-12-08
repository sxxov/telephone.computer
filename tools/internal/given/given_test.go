package given_test

import (
	"fmt"
	"go/ast"
	"go/types"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/given"
)

// analyzer reports each of the package's functions taken as a value, and where what a call of check or lenient is given
// reaches a value the walk does not trust. Its walks follow a conversion to a type with no methods, an index, a slice,
// a dereference, a unary operand, a literal's elements, append's operands and those of errors.Join and fmt.Errorf;
// another builtin's result holds nothing, and recover's is a leaf; a call of whole is a leaf whole. Their leaves' trust
// test trusts a constant of a type with no methods and a call of trusted. check trusts no open variable, and lenient
// every one. It also reports each leaf check's walk reaches from what a call of leaves is given, and which are hidden.
var analyzer = &analysis.Analyzer{
	Name:     "giventest",
	Doc:      "reports where what check and lenient are given reaches an untrusted value",
	Run:      run,
	Requires: []*analysis.Analyzer{given.Analyzer},
}

func run(pass *analysis.Pass) (any, error) {
	index := pass.ResultOf[given.Analyzer].(*given.Index)
	follow := func(x ast.Expr) ([]ast.Expr, bool) {
		switch x := x.(type) {
		case *ast.SliceExpr:
			return []ast.Expr{x.X}, true
		case *ast.IndexExpr:
			return []ast.Expr{x.X}, true
		case *ast.StarExpr:
			return []ast.Expr{x.X}, true
		case *ast.UnaryExpr:
			return []ast.Expr{x.X}, true
		case *ast.CompositeLit:
			var elements []ast.Expr
			for _, element := range x.Elts {
				if kv, ok := element.(*ast.KeyValueExpr); ok {
					element = kv.Value
				}
				elements = append(elements, element)
			}
			return elements, true
		case *ast.CallExpr:
			if findCallee(pass, x) == "whole" {
				return []ast.Expr{x}, true
			}
			if tv := pass.TypesInfo.Types[x.Fun]; tv.IsType() && len(x.Args) == 1 {
				return x.Args, isTransparent(tv.Type)
			}
			if b, ok := pass.TypesInfo.Uses[findIdent(x.Fun)].(*types.Builtin); ok {
				if b.Name() == "append" {
					return x.Args, true
				}
				return nil, b.Name() != "recover" // make, len and the rest hold none; recover is a leaf
			}
			return given.ListCallOperands(pass.TypesInfo, x)
		}
		return nil, false
	}
	leaf := func(x ast.Expr) bool {
		if tv := pass.TypesInfo.Types[x]; tv.Value != nil {
			return isTransparent(tv.Type)
		}
		return findCallee(pass, x) == "trusted"
	}
	walks := map[string]*given.Walk{
		"check":   {Index: index, Follow: follow, Leaf: leaf},
		"lenient": {Index: index, Follow: follow, Leaf: leaf, Open: true},
	}
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			if id, ok := node.(*ast.Ident); ok {
				if fn, ok := pass.TypesInfo.Uses[id].(*types.Func); ok && fn.Pkg() == pass.Pkg && index.IsValued(id) {
					pass.Reportf(id.Pos(), "%s is taken as a value", id.Name)
				}
			}
			reportFromVariables(pass, walks["check"], node)
			if call, ok := node.(*ast.CallExpr); ok && len(call.Args) == 1 {
				name, arg := findCallee(pass, call), call.Args[0]
				reportInputs(pass, walks["check"], name, arg)
				if walk := walks[name]; walk != nil {
					if at := walk.FindUntrusted(arg); at != nil {
						pass.Reportf(at.Pos(), "%s is given %s", name, types.ExprString(at))
					}
				}
			}
			return true
		})
	}
	return nil, nil
}

func reportInputs(pass *analysis.Pass, walk *given.Walk, name string, arg ast.Expr) {
	switch name {
	case "rootOf":
		if v := walk.FindRootVariable(arg); v != nil {
			pass.Reportf(arg.Pos(), "root is %s", v.Name())
		} else {
			pass.Reportf(arg.Pos(), "no variable root")
		}
	case "writerInputs":
		for _, input := range walk.FindWriterInputs(arg) {
			pass.Reportf(input.Pos(), "writer input %s", types.ExprString(input))
		}
	case "writtenInputs":
		if v, ok := pass.TypesInfo.ObjectOf(findIdent(arg)).(*types.Var); ok && len(walk.ListWritten(v)) > 0 {
			pass.Reportf(arg.Pos(), "%s is written to", v.Name())
		}
	case "leaves":
		walk.VisitLeaves(arg, func(leaf ast.Expr, result int, hidden bool) {
			var which string
			if result >= 0 {
				which = fmt.Sprintf(", result %d", result)
			}
			pass.Reportf(leaf.Pos(), "leaves reaches %s%s%s", types.ExprString(leaf), which,
				map[bool]string{true: ", hidden"}[hidden])
		})
	case "valueLeaves":
		walk.Index.VisitLeaves(arg, func(leaf ast.Expr) {
			pass.Reportf(leaf.Pos(), "value leaf %s", types.ExprString(leaf))
		})
	}
}

// reportFromVariables reports each leaf walk reaches from a variable node declares: each field of a struct type named
// walked*, and each clause's variable of a type switch whose binding is named clause.
func reportFromVariables(pass *analysis.Pass, walk *given.Walk, node ast.Node) {
	of := func(v *types.Var) {
		walk.VisitVarLeaves(v, func(leaf ast.Expr, _ int, hidden bool) {
			pass.Reportf(leaf.Pos(), "%s reaches %s%s", v.Name(), types.ExprString(leaf),
				map[bool]string{true: ", hidden"}[hidden])
		})
	}
	switch node := node.(type) {
	case *ast.TypeSpec:
		if st, ok := node.Type.(*ast.StructType); ok && strings.HasPrefix(node.Name.Name, "walked") {
			for _, field := range st.Fields.List {
				for _, name := range field.Names {
					of(pass.TypesInfo.Defs[name].(*types.Var))
				}
			}
		}
	case *ast.TypeSwitchStmt:
		for _, clause := range node.Body.List {
			if v, ok := pass.TypesInfo.Implicits[clause].(*types.Var); ok && v.Name() == "clause" {
				of(v)
			}
		}
	}
}

func findIdent(x ast.Expr) *ast.Ident {
	id, _ := ast.Unparen(x).(*ast.Ident)
	return id
}

// isTransparent reports whether a value of type t prints what it was made from: t has no methods, so no String or
// Error.
func isTransparent(t types.Type) bool { return types.NewMethodSet(types.NewPointer(t)).Len() == 0 }

// findCallee finds the name of the function node calls, or "".
func findCallee(pass *analysis.Pass, node ast.Node) string {
	if call, ok := node.(*ast.CallExpr); ok {
		if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); ok {
			return fn.Name()
		}
	}
	return ""
}

func TestTheWalkReachesEveryLeafAValueIsGiven(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), analyzer, "flow", "parts")
}
