package connecterror

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
)

// texts judges constant text by a walk over what the package gives its values (tools/internal/given), whose leaves
// are constant text when leaf says so; an open variable, which may be given anything, is none.
type texts struct {
	pass *analysis.Pass
	walk given.Walk
}

var errorType = types.Universe.Lookup("error").Type()

// checkTexts reports, in files, each Connect error made of what is no constant text, a constructor taken as a value,
// whose calls no rule sees, each sentinel declared with what is none, and each sentinel assigned again or addressed,
// through which it may be.
func checkTexts(pass *analysis.Pass, files []*ast.File) {
	t := &texts{pass: pass}
	t.walk = given.Walk{Index: given.New(pass, files), Leaf: t.leaf}
	for _, file := range files {
		for _, decl := range file.Decls {
			if gen, ok := decl.(*ast.GenDecl); ok && gen.Tok == token.VAR {
				for _, spec := range gen.Specs {
					t.checkSentinels(spec.(*ast.ValueSpec))
				}
			}
		}
		called := map[*ast.Ident]bool{} // the identifiers that name a call's function
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				if fn, ok := pass.TypesInfo.Uses[node].(*types.Func); ok && constructors[names.Full(fn)] && !called[node] {
					pass.Reportf(node.Pos(), "connect.%s taken as a value makes a Connect error whose text no rule sees: "+
						"call it, with constant text", fn.Name())
				}
			case *ast.CallExpr:
				called[names.Ident(node.Fun)] = true
				fn := typeutil.Callee(pass.TypesInfo, node)
				if constructors[names.Full(fn)] && len(node.Args) == 2 && !t.constant(node.Args[1]) {
					pass.Reportf(node.Args[1].Pos(), "connect.%s's error is text the client reads, or for an internal "+
						"error the log: give it a sentinel, errors.New of a constant, or fmt.Errorf of constant text "+
						"that wraps one with %%w", fn.Name())
				}
			case *ast.AssignStmt:
				for _, lhs := range node.Lhs {
					t.checkWrite(lhs, "assigns")
				}
			case *ast.UnaryExpr:
				if node.Op == token.AND {
					t.checkWrite(node.X, "addresses")
				}
			}
			return true
		})
	}
}

// checkWrite reports expr when it names a sentinel, which what does may give other text.
func (t *texts) checkWrite(expr ast.Expr, what string) {
	if v := t.sentinel(expr); v != nil {
		t.pass.Reportf(expr.Pos(), "%s the sentinel %s, whose text a Connect error may carry: a sentinel is given its "+
			"text once, where it is declared", what, v.Name())
	}
}

// sentinel is the package-level variable typed error that expr names, in any package, or nil. A struct's field, which
// names.Full names too, is a value of its own.
func (t *texts) sentinel(expr ast.Expr) *types.Var {
	id := names.Ident(expr)
	if id == nil {
		return nil
	}
	v, ok := t.pass.TypesInfo.ObjectOf(id).(*types.Var)
	if !ok || v.IsField() || names.Full(v) == "" || !types.Identical(v.Type(), errorType) {
		return nil
	}
	return v
}

// constant reports whether expr is constant text: each leaf the walk reaches is, through the variables, the package's
// functions and the operands of errors.Join and fmt.Errorf it follows. A number is constant text only as a constant.
func (t *texts) constant(expr ast.Expr) bool { return t.walk.Untrusted(expr) == nil }

// leaf reports whether expr, a value the walk does not follow, is constant text: a constant of a basic type (one of
// another type may have an Error or a String method, which may return anything), a sentinel, or errors.New of
// constant text. A slice, such as fmt.Errorf's operands spread, never is.
func (t *texts) leaf(expr ast.Expr) bool {
	tv := t.pass.TypesInfo.Types[expr]
	if _, basic := types.Unalias(tv.Type).(*types.Basic); tv.Value != nil && basic || t.sentinel(expr) != nil {
		return true
	}
	call, ok := expr.(*ast.CallExpr)
	return ok && names.Full(typeutil.Callee(t.pass.TypesInfo, call)) == "errors.New" && t.constant(call.Args[0])
}

// checkSentinels reports a package-level variable typed error that is declared with what is no constant text, as one
// of a call's results is. One given a *connect.Error is check's to report; one declared with no value is nil.
func (t *texts) checkSentinels(spec *ast.ValueSpec) {
	for i, name := range spec.Names {
		if t.sentinel(name) == nil || len(spec.Values) == 0 {
			continue
		}
		value := spec.Values[0]
		if len(spec.Values) == len(spec.Names) {
			value = spec.Values[i]
			if holdsError(t.pass.TypesInfo.TypeOf(value)) || t.constant(value) {
				continue
			}
		}
		t.pass.Reportf(value.Pos(), "%s is a sentinel, whose text a Connect error may carry: declare it with "+
			"errors.New of a constant, or fmt.Errorf of constant text", name.Name)
	}
}
