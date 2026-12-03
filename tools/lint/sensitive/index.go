package sensitive

import (
	"go/ast"
	"go/types"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/holds"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// index is what the flow rule reads of one package: the functions it uses other than by calling them, and its
// non-test parameters, receivers and named results. The error rule reads only its pass, and asks tools/internal/given
// the rest, the files it judges included. Both ask it which types may hold an error (holdsError).
type index struct {
	pass  *analysis.Pass
	files []*ast.File
	// values are the functions used other than called, whose callers are unknown.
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
		pass:   pass,
		values: map[*types.Func]bool{}, params: map[*types.Var]param{}, receivers: map[*types.Var]*types.Func{},
		results: map[*types.Var]param{}, errors: holds.New(isErrorLike, holds.MatchEveryField, isOwnNamed),
	}
	known := pass.ResultOf[given.Analyzer].(*given.Index)
	unindexedCalls := map[*ast.Ident]bool{}
	for _, file := range pass.Files {
		test := scope.IsTestFile(pass, file)
		code := scope.IsCodeFile(pass, file)
		if !test {
			x.files = append(x.files, file)
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CallExpr:
				if !code {
					unindexedCalls[names.FindIdent(node.Fun)] = true // test and generated calls are outside given's files
				}
			case *ast.FuncDecl:
				if fn, ok := pass.TypesInfo.Defs[node.Name].(*types.Func); ok && !test {
					x.declare(node, fn)
				}
			case *ast.FuncLit:
				if !test {
					x.recordFields(node.Type.Params, param{})
				}
			}
			return true
		})
	}
	for ident, obj := range pass.TypesInfo.Uses {
		if fn, ok := obj.(*types.Func); ok && fn.Pkg() == pass.Pkg && !unindexedCalls[ident] && known.IsValued(ident) {
			x.values[fn.Origin()] = true
		}
	}
	return x
}

func (x *index) declare(decl *ast.FuncDecl, fn *types.Func) {
	exported := decl.Name.IsExported()
	x.recordFields(decl.Type.Params, param{fn: fn, exported: exported})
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

// recordFields records a parameter list's names, each with its index in the list.
func (x *index) recordFields(list *ast.FieldList, of param) {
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

// isOpen says fn's callers are unknown, so what it hands them leaves: it is exported, or used other than called.
func (x *index) isOpen(fn *types.Func) bool {
	return fn == nil || fn.Exported() || x.values[fn.Origin()]
}

// holdsError says a value of type t may hold an error: an error, a type that implements error, an interface that
// may hold one (error, any, or one with an Error method), a tuple or what scope.ListElements finds of one, or a struct
// with such a field, through the content path's named types (tools/internal/holds, with isErrorLike and isOwnNamed).
// Another package's struct is not looked into.
func (x *index) holdsError(t types.Type) bool { return x.errors.Find(t) != nil }
