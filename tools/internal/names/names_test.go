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

type B T

type E struct{ g int }

type W struct {
	E
}

type P[X any] struct{ p X }

var I P[int]

func (T) M() {}

type A = *T

var V int

const C = 1

func G[E any](e E) E { return e }

func K[M ~map[string]int, S interface{ ~[]int | ~[]uint }](m M, s S) {}

func F() {
	var local int
	_ = local
	_ = (G[int])(1)
	_ = T{}.f
	T{}.M()
	_ = V
	_ = []int{1}[0]
	type L struct{ h int }
}
`

// checkSource parses and type-checks source, and returns its package, its info and F's body.
func checkSource(t *testing.T) (*types.Package, *types.Info, []ast.Stmt) {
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

// FindIdent names the identifier through parentheses, selectors and an instantiation; a literal names none.
func TestIdent(t *testing.T) {
	t.Parallel()
	_, info, body := checkSource(t)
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
		got := names.FindIdent(tc.expr)
		if got == nil && tc.want != "" || got != nil && (got.Name != tc.want || info.Uses[got] == nil) {
			t.Errorf("%s: Ident = %v, want %q", tc.name, got, tc.want)
		}
	}
}

// FormatFull names functions, methods, package-level variables, package-level types and their structs' fields, and
// nothing else. A field reached through an embedded struct, a type defined from another or an instantiation is the
// declaring struct's.
func TestFull(t *testing.T) {
	t.Parallel()
	pkg, info, body := checkSource(t)
	local := info.Defs[body[0].(*ast.DeclStmt).Decl.(*ast.GenDecl).Specs[0].(*ast.ValueSpec).Names[0]]
	localType := info.Defs[body[len(body)-1].(*ast.DeclStmt).Decl.(*ast.GenDecl).Specs[0].(*ast.TypeSpec).Name]
	method, _, _ := types.LookupFieldOrMethod(pkg.Scope().Lookup("T").Type(), false, pkg, "M")
	field := func(t types.Type) types.Object { return t.Underlying().(*types.Struct).Field(0) }
	embedded, _, _ := types.LookupFieldOrMethod(pkg.Scope().Lookup("W").Type(), false, pkg, "g")
	var none *types.Func
	var noType *types.TypeName
	var noConst *types.Const
	for _, tc := range []struct {
		name string
		obj  types.Object
		want string
	}{
		{"a function", pkg.Scope().Lookup("F"), "telephone.computer/x.F"},
		{"a method", method, "(telephone.computer/x.T).M"},
		{"a package-level variable", pkg.Scope().Lookup("V"), "telephone.computer/x.V"},
		{"a local variable", local, ""},
		{"a package-level constant", pkg.Scope().Lookup("C"), "telephone.computer/x.C"},
		{"a predeclared constant", types.Universe.Lookup("true"), ""},
		{"a type", pkg.Scope().Lookup("T"), "telephone.computer/x.T"},
		{"an alias", pkg.Scope().Lookup("A"), "telephone.computer/x.A"},
		{"a local type", localType, ""},
		{"a field", field(pkg.Scope().Lookup("T").Type()), "telephone.computer/x.T.f"},
		{"a field through an embedded struct", embedded, "telephone.computer/x.E.g"},
		{"a field of a type defined from another", field(pkg.Scope().Lookup("B").Type()), "telephone.computer/x.T.f"},
		{"a field of an instantiation", field(pkg.Scope().Lookup("I").Type()), "telephone.computer/x.P.p"},
		{"a local struct's field", field(localType.Type()), ""},
		{"a predeclared type", types.Universe.Lookup("error"), ""},
		{"no function", none, ""},
		{"no type", noType, ""},
		{"no constant", noConst, ""},
		{"nothing", nil, ""},
	} {
		if got := names.FormatFull(tc.obj); got != tc.want {
			t.Errorf("%s: Full = %q, want %q", tc.name, got, tc.want)
		}
	}
}

// IsBoolean and IsNumber look through a named type; a byte and a rune, which may be a character, are no number.
func TestBooleanAndNumber(t *testing.T) {
	t.Parallel()
	pkg, _, _ := checkSource(t)
	named := func(u types.Type) types.Type {
		return types.NewNamed(types.NewTypeName(0, pkg, "N", nil), u, nil)
	}
	for _, tc := range []struct {
		name            string
		t               types.Type
		boolean, number bool
	}{
		{"a bool", types.Typ[types.Bool], true, false},
		{"an untyped bool, a comparison's", types.Typ[types.UntypedBool], true, false},
		{"a named bool", named(types.Typ[types.Bool]), true, false},
		{"an int", types.Typ[types.Int], false, true},
		{"a named uint32", named(types.Typ[types.Uint32]), false, true},
		{"a float", types.Typ[types.Float64], false, true},
		{"an untyped int, a constant's", types.Typ[types.UntypedInt], false, true},
		{"a byte", types.Universe.Lookup("byte").Type(), false, false},
		{"a rune", types.Universe.Lookup("rune").Type(), false, false},
		{"a string", types.Typ[types.String], false, false},
		{"a struct", pkg.Scope().Lookup("T").Type(), false, false},
		{"a pointer to an int", types.NewPointer(types.Typ[types.Int]), false, false},
		{"nothing", nil, false, false},
	} {
		if got := names.IsBoolean(tc.t); got != tc.boolean {
			t.Errorf("%s: Boolean = %t, want %t", tc.name, got, tc.boolean)
		}
		if got := names.IsNumber(tc.t); got != tc.number {
			t.Errorf("%s: Number = %t, want %t", tc.name, got, tc.number)
		}
	}
}

// FindNamed looks through an alias and a pointer.
func TestNamed(t *testing.T) {
	t.Parallel()
	pkg, _, _ := checkSource(t)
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
		if got := names.FindNamed(tc.t); got == nil && tc.want != nil || got != nil && got != tc.want {
			t.Errorf("%s: Named = %v, want %v", tc.name, got, tc.want)
		}
	}
}

// A file binds an import to its path's last element, to the name it gives it, or to a dot, the path written as an
// interpreted or a raw string; a blank import, and a file that does not import it, bind nothing.
func TestBinding(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, imports, local string
		dot                  bool
	}{
		{"by the path's last element", `import "example.com/a/pkg"`, "pkg", false},
		{"by a name", `import p "example.com/a/pkg"`, "p", false},
		{"written as a raw string", "import p `example.com/a/pkg`", "p", false},
		{"with a dot", `import . "example.com/a/pkg"`, "", true},
		{"blank", `import _ "example.com/a/pkg"`, "", false},
		{"blank, then by a name", "import (\n\t_ \"example.com/a/pkg\"\n\tq \"example.com/a/pkg\"\n)", "q", false},
		{"not at all", `import "example.com/a/other"`, "", false},
	} {
		file, err := parser.ParseFile(token.NewFileSet(), "x.go", "package x\n\n"+tc.imports+"\n", parser.ImportsOnly)
		if err != nil {
			t.Fatal(err)
		}
		if local, dot := names.FindBinding(file, "example.com/a/pkg"); local != tc.local || dot != tc.dot {
			t.Errorf("%s: Binding = %q, %v; want %q, %v", tc.name, local, dot, tc.local, tc.dot)
		}
	}
}

// FindCoreType gives a type's underlying type, and a type parameter's one term's, but not a choice of several.
func TestCoreType(t *testing.T) {
	t.Parallel()
	pkg, _, _ := checkSource(t)
	params := pkg.Scope().Lookup("K").Type().(*types.Signature).Params()
	typ := pkg.Scope().Lookup("T").Type()
	for _, tc := range []struct {
		name string
		t    types.Type
		want string
	}{
		{"a named struct", typ, "struct{f int}"},
		{"a type parameter of one term", params.At(0).Type(), "map[string]int"},
		{"a type parameter of two terms", params.At(1).Type(), "interface{~[]int | ~[]uint}"},
	} {
		if got := names.FindCoreType(tc.t).String(); got != tc.want {
			t.Errorf("%s: FindCoreType = %s, want %s", tc.name, got, tc.want)
		}
	}
}
