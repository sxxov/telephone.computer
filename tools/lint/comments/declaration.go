package comments

import (
	"go/ast"
	"go/token"
	"strings"

	"telephone.computer/tools/lint"
)

// A declaration is a name some code declares, with the comments that document it.
type declaration struct {
	name *ast.Ident
	// names are every name the declaration declares, as const a, b = 1, 2 declares two.
	names []string
	// doc is the doc comment's text, and line the text of the comment that ends the declaration's line.
	doc, line string
	// words are the words of the declaration's code: its names, and those of its parameters, results and types.
	words []string
	// values are the expressions a const or var declaration gives its names.
	values []ast.Expr
}

// listDeclarations returns each declaration in file that a comment documents: a function, a type, a const or var
// and a struct's field or an interface's method, inside a function's body too. A method's signature holds its
// receiver's type, and a named type's field or method holds the type's name. A comment over a parenthesized
// declaration's group documents the group, not one of its names.
func listDeclarations(file *ast.File) []declaration {
	var decls []declaration
	add := func(names []*ast.Ident, doc, line *ast.CommentGroup, values []ast.Expr, code ...ast.Node) {
		if len(names) == 0 || doc == nil && line == nil {
			return
		}
		d := declaration{name: names[0], doc: readDeclarationText(doc), line: readDeclarationText(line), values: values}
		for _, name := range names {
			d.names = append(d.names, name.Name)
			d.words = append(d.words, lint.SplitWords(name.Name)...)
		}
		for _, node := range code {
			d.words = append(d.words, collectDeclarationWords(node)...)
		}
		decls = append(decls, d)
	}
	owned := map[*ast.Field]bool{}
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncDecl:
			code := []ast.Node{node.Type}
			if node.Recv != nil {
				code = append(code, node.Recv)
			}
			add([]*ast.Ident{node.Name}, node.Doc, nil, nil, code...)
		case *ast.GenDecl:
			for _, spec := range node.Specs {
				doc := findSpecDeclarationDoc(node, spec)
				switch spec := spec.(type) {
				case *ast.TypeSpec:
					add([]*ast.Ident{spec.Name}, doc, spec.Comment, nil, spec)
					for _, field := range listOwnedFields(spec) {
						owned[field] = true
						add(field.Names, field.Doc, field.Comment, nil, field, spec.Name)
					}
				case *ast.ValueSpec:
					add(spec.Names, doc, spec.Comment, spec.Values, spec)
				}
			}
		case *ast.Field:
			if !owned[node] {
				add(node.Names, node.Doc, node.Comment, nil, node)
			}
		}
		return true
	})
	return decls
}

// listOwnedFields returns the fields of spec's struct or the methods of its interface, whose type's name is a word of
// their signature as a receiver's is of a method's.
func listOwnedFields(spec *ast.TypeSpec) []*ast.Field {
	switch t := spec.Type.(type) {
	case *ast.StructType:
		return t.Fields.List
	case *ast.InterfaceType:
		return t.Methods.List
	}
	return nil
}

// findSpecDeclarationDoc returns the doc of spec, which go/parser gives decl when it declares spec alone,
// unparenthesized.
func findSpecDeclarationDoc(decl *ast.GenDecl, spec ast.Spec) *ast.CommentGroup {
	var doc *ast.CommentGroup
	switch spec := spec.(type) {
	case *ast.TypeSpec:
		doc = spec.Doc
	case *ast.ValueSpec:
		doc = spec.Doc
	}
	if doc == nil && decl.Lparen == token.NoPos {
		doc = decl.Doc
	}
	return doc
}

// readDeclarationText returns group's text less its directives, or "" for no group.
func readDeclarationText(group *ast.CommentGroup) string {
	if group == nil {
		return ""
	}
	return strings.TrimSpace(group.Text())
}

// collectDeclarationWords returns the words of each name node's code holds, split as a name splits. A function
// literal gives its signature's words, not its body's, as a function declaration does.
func collectDeclarationWords(node ast.Node) []string {
	var words []string
	ast.Inspect(node, func(n ast.Node) bool {
		if lit, ok := n.(*ast.FuncLit); ok {
			words = append(words, collectDeclarationWords(lit.Type)...)
			return false
		}
		if ident, ok := n.(*ast.Ident); ok {
			words = append(words, lint.SplitWords(ident.Name)...)
		}
		return true
	})
	return words
}
