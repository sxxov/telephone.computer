package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/holds"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// index is what the flow rule reads of one package outside its tests: its function declarations, the static calls
// of its functions, the functions it uses other than by calling them, and its declared parameters, receivers and
// named results. The error rule reads only its pass, and asks tools/internal/given the rest, the files it judges
// included. Both ask it which types may hold an error (holdsError).
type index struct {
	pass  *analysis.Pass
	files []*ast.File
	decls map[*types.Func]*ast.FuncDecl
	// calls are the static calls of each of the package's functions, by its origin; values, the functions used other
	// than called (a test's calls count as calls), whose callers are unknown.
	calls  map[*types.Func][]*ast.CallExpr
	values map[*types.Func]bool
	// params are each declared parameter's function and index, a function literal's with no function; receivers and
	// results, each receiver's and named result's function, and the result's index.
	params    map[*types.Var]param
	receivers map[*types.Var]*types.Func
	results   map[*types.Var]param
	errors    *holds.Finder
}

type param struct {
	fn       *types.Func
	index    int
	variadic bool
	exported bool
}

func newIndex(pass *analysis.Pass) *index {
	x := &index{
		pass: pass, decls: map[*types.Func]*ast.FuncDecl{}, calls: map[*types.Func][]*ast.CallExpr{},
		values: map[*types.Func]bool{}, params: map[*types.Var]param{}, receivers: map[*types.Var]*types.Func{},
		results: map[*types.Var]param{}, errors: holds.New(errorLike, holds.Every, ownNamed),
	}
	called := map[*ast.Ident]bool{}
	for _, file := range pass.Files {
		test := scope.TestFile(pass, file)
		if !test {
			x.files = append(x.files, file)
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CallExpr:
				called[names.Ident(node.Fun)] = true // a test's calls pass nothing that leaves
				if fn := x.callee(node); fn != nil && !test {
					x.calls[fn] = append(x.calls[fn], node)
				}
			case *ast.FuncDecl:
				if fn, ok := pass.TypesInfo.Defs[node.Name].(*types.Func); ok && !test {
					x.declare(node, fn)
				}
			case *ast.FuncLit:
				if !test {
					x.fields(node.Type.Params, param{})
				}
			}
			return true
		})
	}
	for ident, obj := range pass.TypesInfo.Uses {
		if fn, ok := obj.(*types.Func); ok && fn.Pkg() == pass.Pkg && !called[ident] {
			x.values[fn.Origin()] = true
		}
	}
	return x
}

func (x *index) declare(decl *ast.FuncDecl, fn *types.Func) {
	if decl.Body != nil {
		x.decls[fn] = decl
	}
	exported := decl.Name.IsExported()
	x.fields(decl.Type.Params, param{fn: fn, exported: exported})
	if decl.Type.Results != nil {
		i := 0
		for _, field := range decl.Type.Results.List {
			for _, name := range field.Names {
				if v, ok := x.pass.TypesInfo.Defs[name].(*types.Var); ok {
					x.results[v] = param{fn: fn, index: i, exported: exported}
				}
				i++
			}
		}
	}
	if decl.Recv != nil {
		for _, field := range decl.Recv.List {
			for _, name := range field.Names {
				if v, ok := x.pass.TypesInfo.Defs[name].(*types.Var); ok {
					x.receivers[v] = fn
				}
			}
		}
	}
}

// fields records a parameter list's names, each with its index in the list.
func (x *index) fields(list *ast.FieldList, of param) {
	i := 0
	for _, field := range list.List {
		_, variadic := field.Type.(*ast.Ellipsis)
		for _, name := range field.Names {
			if v, ok := x.pass.TypesInfo.Defs[name].(*types.Var); ok {
				x.params[v] = param{fn: of.fn, index: i, variadic: variadic, exported: of.exported}
			}
			i++
		}
		if len(field.Names) == 0 {
			i++
		}
	}
}

// callee is the package's function a call names statically, by its origin, or nil.
func (x *index) callee(call *ast.CallExpr) *types.Func {
	if fn := typeutil.StaticCallee(x.pass.TypesInfo, call); fn != nil && fn.Pkg() == x.pass.Pkg {
		return fn.Origin()
	}
	return nil
}

// open says fn's callers are unknown, so what it hands them leaves: it is exported, or used other than called.
func (x *index) open(fn *types.Func) bool {
	return fn == nil || fn.Exported() || x.values[fn.Origin()]
}

// args are the arguments call passes to the parameter at index, a variadic one's every argument.
func args(call *ast.CallExpr, p param) []ast.Expr {
	switch {
	case p.index >= len(call.Args): // a variadic parameter given nothing
		return nil
	case p.variadic && !call.Ellipsis.IsValid():
		return call.Args[p.index:]
	}
	return call.Args[p.index : p.index+1]
}
