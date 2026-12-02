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

// ListDeclarations yields non-test function declarations with bodies, including generated declarations.
func (x *Index) ListDeclarations() iter.Seq2[*types.Func, *ast.FuncDecl] {
	return func(yield func(*types.Func, *ast.FuncDecl) bool) {
		for fn, decl := range x.decls {
			if !yield(fn, decl.node) {
				return
			}
		}
	}
}

// FindDeclaration returns fn's non-test declaration with a body, if the package declares one.
func (x *Index) FindDeclaration(fn *types.Func) *ast.FuncDecl { return x.decls[fn.Origin()].node }

// findCodeDeclaration finds a declaration whose values the index records.
func (x *Index) findCodeDeclaration(fn *types.Func) *ast.FuncDecl {
	if fn != nil {
		if decl := x.decls[fn.Origin()]; decl.code {
			return decl.node
		}
	}
	return nil
}
