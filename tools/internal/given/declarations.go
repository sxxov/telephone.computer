package given

import (
	"go/ast"
	"go/types"
	"iter"
)

type declaration struct {
	node *ast.FuncDecl
	code bool
}

// Declarations yields non-test function declarations with bodies, including generated declarations.
func (x *Index) Declarations() iter.Seq2[*types.Func, *ast.FuncDecl] {
	return func(yield func(*types.Func, *ast.FuncDecl) bool) {
		for fn, decl := range x.decls {
			if !yield(fn, decl.node) {
				return
			}
		}
	}
}

// Declaration returns fn's non-test declaration with a body, if the package declares one.
func (x *Index) Declaration(fn *types.Func) *ast.FuncDecl { return x.decls[fn.Origin()].node }

// codeDeclaration is a declaration whose values the index records.
func (x *Index) codeDeclaration(fn *types.Func) *ast.FuncDecl {
	if fn != nil {
		if decl := x.decls[fn.Origin()]; decl.code {
			return decl.node
		}
	}
	return nil
}
