package names_test

import (
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"testing"

	"telephone.computer/tools/internal/names"
)

const source = `package x

type T struct{ f int }

func (T) M() {}

type A = *T

var V int

func G[E any](e E) E { return e }

func F() {
	var local int
	_ = local
	_ = (G[int])(1)
	_ = T{}.f
	T{}.M()
	_ = V
	_ = []int{1}[0]
}
`

// checked parses and type-checks source, and returns its package, its info and F's body.
func checked(t *testing.T) (*types.Package, *types.Info, []ast.Stmt) {
	t.Helper()
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, "x.go", source, 0)
	if err != nil {
		t.Fatal(err)
	}
	info := &types.Info{Uses: map[*ast.Ident]types.Object{}, Defs: map[*ast.Ident]types.Object{}}
	pkg, err := (&types.Config{}).Check("telephone.computer/x", fset, []*ast.File{file}, info)
	if err != nil {
		t.Fatal(err)
	}
	return pkg, info, file.Decls[len(file.Decls)-1].(*ast.FuncDecl).Body.List
}

// Ident names the identifier through parentheses, selectors and an instantiation; a literal names none.
func TestIdent(t *testing.T) {
	t.Parallel()
	_, info, body := checked(t)
	value := func(i int) ast.Expr { return body[i].(*ast.AssignStmt).Rhs[0] }
	call := func(i int) ast.Expr { return body[i].(*ast.ExprStmt).X.(*ast.CallExpr).Fun }
	for _, tc := range []struct {
		name string
		expr ast.Expr
		want string
	}{
		{"a generic function, instantiated in parentheses", value(2).(*ast.CallExpr).Fun, "G"},
		{"a field", value(3), "f"},
		{"a method", call(4), "M"},
		{"a variable", value(5), "V"},
		{"a literal", value(6).(*ast.IndexExpr).X, ""},
	} {
		got := names.Ident(tc.expr)
		if got == nil && tc.want != "" || got != nil && (got.Name != tc.want || info.Uses[got] == nil) {
			t.Errorf("%s: Ident = %v, want %q", tc.name, got, tc.want)
		}
	}
}

// Full names functions, methods and package-level variables, and nothing else.
func TestFull(t *testing.T) {
	t.Parallel()
	pkg, info, body := checked(t)
	local := info.Defs[body[0].(*ast.DeclStmt).Decl.(*ast.GenDecl).Specs[0].(*ast.ValueSpec).Names[0]]
	method, _, _ := types.LookupFieldOrMethod(pkg.Scope().Lookup("T").Type(), false, pkg, "M")
	var none *types.Func
	for _, tc := range []struct {
		name string
		obj  types.Object
		want string
	}{
		{"a function", pkg.Scope().Lookup("F"), "telephone.computer/x.F"},
		{"a method", method, "(telephone.computer/x.T).M"},
		{"a package-level variable", pkg.Scope().Lookup("V"), "telephone.computer/x.V"},
		{"a local variable", local, ""},
		{"a type", pkg.Scope().Lookup("T"), ""},
		{"no function", none, ""},
		{"nothing", nil, ""},
	} {
		if got := names.Full(tc.obj); got != tc.want {
			t.Errorf("%s: Full = %q, want %q", tc.name, got, tc.want)
		}
	}
}

// Named looks through an alias and a pointer.
func TestNamed(t *testing.T) {
	t.Parallel()
	pkg, _, _ := checked(t)
	typ := pkg.Scope().Lookup("T").Type()
	for _, tc := range []struct {
		name string
		t    types.Type
		want types.Type
	}{
		{"a named type", typ, typ},
		{"a pointer to it", types.NewPointer(typ), typ},
		{"an alias of the pointer", pkg.Scope().Lookup("A").Type(), typ},
		{"a basic type", types.Typ[types.Int], nil},
	} {
		if got := names.Named(tc.t); got == nil && tc.want != nil || got != nil && got != tc.want {
			t.Errorf("%s: Named = %v, want %v", tc.name, got, tc.want)
		}
	}
}
