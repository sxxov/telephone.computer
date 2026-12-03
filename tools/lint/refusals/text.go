package refusals

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
)

// texts judges constant text by a walk over what the package gives its values (tools/internal/given), which follow
// says it follows through and whose leaves are constant text when leaf says so; an open variable, which may be given
// anything, is none.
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
	t.walk = given.Walk{Index: pass.ResultOf[given.Analyzer].(*given.Index), Follow: t.follow, Leaf: t.isTextLeaf}
	for _, file := range files {
		for _, decl := range file.Decls {
			if gen, ok := decl.(*ast.GenDecl); ok && gen.Tok == token.VAR {
				for _, spec := range gen.Specs {
					t.checkSentinels(spec.(*ast.ValueSpec))
				}
			}
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				if fn, ok := pass.TypesInfo.Uses[node].(*types.Func); ok && constructors[names.FormatFull(fn)] && t.walk.IsValued(node) {
					pass.Reportf(node.Pos(), "connect.%s taken as a value makes a Connect error whose text no rule sees: "+
						"call it, with constant text", fn.Name())
				}
			case *ast.CallExpr:
				fn := typeutil.Callee(pass.TypesInfo, node)
				if constructors[names.FormatFull(fn)] && len(node.Args) == 2 && !t.isConstantText(node.Args[1]) {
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
	if v := t.findTextSentinel(expr); v != nil {
		t.pass.Reportf(expr.Pos(), "%s the sentinel %s, whose text a Connect error may carry: a sentinel is given its "+
			"text once, where it is declared", what, v.Name())
	}
}

// findTextSentinel returns the package-level variable typed error that expr names, in any package, or nil. A struct's
// field, which names.FormatFull names too, is a value of its own.
func (t *texts) findTextSentinel(expr ast.Expr) *types.Var {
	id := names.FindIdent(expr)
	if id == nil {
		return nil
	}
	v, ok := t.pass.TypesInfo.ObjectOf(id).(*types.Var)
	if !ok || v.IsField() || names.FormatFull(v) == "" || !types.Identical(v.Type(), errorType) {
		return nil
	}
	return v
}

// isConstantText reports whether expr is constant text: each leaf the walk reaches is, through the variables, the
// package's functions and the values follow names. A number is constant text only as a constant.
func (t *texts) isConstantText(expr ast.Expr) bool { return t.walk.FindUntrusted(expr) == nil }

// follow names what the walk follows expr through: a conversion's operand, to a type with no methods (transparent),
// errors.New's text, and the operands of errors.Join and fmt.Errorf (given.ListCallOperands).
func (t *texts) follow(expr ast.Expr) ([]ast.Expr, bool) {
	call, ok := expr.(*ast.CallExpr)
	if !ok {
		return nil, false
	}
	if tv := t.pass.TypesInfo.Types[call.Fun]; tv.IsType() && len(call.Args) == 1 {
		return call.Args, keepsText(tv.Type)
	}
	if names.FormatFull(typeutil.Callee(t.pass.TypesInfo, call)) == "errors.New" {
		return call.Args, true
	}
	return given.ListCallOperands(t.pass.TypesInfo, call)
}

// isTextLeaf reports whether expr, a value the walk does not follow, is constant text: a constant of a type with no
// methods, whether converted to it or declared so (one of another type has an Error or a String method, which may
// return anything), or a sentinel. A slice, such as fmt.Errorf's operands spread, never is.
func (t *texts) isTextLeaf(expr ast.Expr) bool {
	if tv := t.pass.TypesInfo.Types[expr]; tv.Value != nil {
		return keepsText(tv.Type)
	}
	return t.findTextSentinel(expr) != nil
}

// keepsText says a conversion to t keeps what its operand does: t is an interface, whose value keeps its dynamic
// type and its methods, or a type with no methods. A value of a type with methods has an Error or a String of that
// type's, which may print anything.
func keepsText(t types.Type) bool {
	return types.NewMethodSet(types.NewPointer(t)).Len() == 0 // a pointer to an interface has no methods
}

// checkSentinels reports a package-level variable typed error that is declared with what is no constant text, as one of
// a call's results is. One given a *connect.Error is checkSharedVariables' to report; one declared with no value is
// nil.
func (t *texts) checkSentinels(spec *ast.ValueSpec) {
	for i, name := range spec.Names {
		if t.findTextSentinel(name) == nil || len(spec.Values) == 0 {
			continue
		}
		value := spec.Values[0]
		if len(spec.Values) == len(spec.Names) {
			value = spec.Values[i]
			if holdsError(t.pass.TypesInfo.TypeOf(value)) || t.isConstantText(value) {
				continue
			}
		}
		t.pass.Reportf(value.Pos(), "%s is a sentinel, whose text a Connect error may carry: declare it with "+
			"errors.New of a constant, or fmt.Errorf of constant text", name.Name)
	}
}
