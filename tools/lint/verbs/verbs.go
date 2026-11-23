// Package verbs holds rule 1 of proposal 0029: a function's name begins with a verb from tools/lint/verbs.txt, so it
// says what the function does. A reader of the call site learns from the name what a comment would otherwise have to
// say, and the file a name belongs in follows from its words.
package verbs

import (
	"errors"
	"fmt"
	"go/ast"
	"go/types"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// Analyzer judges the name of every function, method and interface method of ours by the lexicon and kept names in
// tools/lint.
var Analyzer = newAnalyzer(lint.Lexicon, lint.Kept)

// A rule is the lexicon a name is judged by and the names the owner keeps.
type rule struct {
	lexicon lexicon
	kept    kept
}

// parseRule reads a rule from the text of verbs.txt and kept.txt.
func parseRule(lexiconText, keptText string) (rule, error) {
	l, lexiconErr := parseLexicon(lexiconText)
	k, keptErr := parseKept(keptText)
	return rule{lexicon: l, kept: k}, errors.Join(lexiconErr, keptErr)
}

// newAnalyzer builds the analyzer from the text of verbs.txt and kept.txt, so a test can hand it its own kept names.
func newAnalyzer(lexiconText, keptText string) *analysis.Analyzer {
	r, err := parseRule(lexiconText, keptText)
	return &analysis.Analyzer{
		Name: "verbs",
		Doc: "reports a function whose name does not begin with a verb from tools/lint/verbs.txt, begins with a vague " +
			"one, asks a yes/no question without returning a bool, or is a bare xOf",
		Run: func(pass *analysis.Pass) (any, error) {
			if err != nil {
				return nil, err
			}
			(&judge{rule: r, pass: pass}).judgePackage()
			return nil, nil
		},
	}
}

// A judge judges the names of one package.
type judge struct {
	rule
	pass *analysis.Pass
	// interfaces maps a method name to the interfaces that declare it, among those of the package, its imports and
	// the universe; collectInterfaces fills it once a name needs it.
	interfaces map[string][]*types.Interface
}

func (j *judge) judgePackage() {
	for _, file := range j.pass.Files {
		if scope.GeneratedFile(j.pass, file) {
			continue
		}
		path := j.pass.Fset.File(file.Pos()).Name()
		inTest := scope.TestFile(j.pass, file)
		for _, decl := range file.Decls {
			switch decl := decl.(type) {
			case *ast.FuncDecl:
				j.judgeFunc(decl, path, inTest)
			case *ast.GenDecl:
				j.judgeInterfaces(decl, path)
			}
		}
	}
}

func (j *judge) judgeFunc(decl *ast.FuncDecl, path string, inTest bool) {
	name := decl.Name.Name
	fn, ok := j.pass.TypesInfo.Defs[decl.Name].(*types.Func)
	if !ok || isMandated(decl, j.pass.Pkg.Name(), inTest) {
		return
	}
	message := j.describeFault(name, decl.Recv == nil, fn.Signature())
	if message == "" || j.kept.holds(name, path) {
		return
	}
	if decl.Recv == nil && isConstructor(name, fn.Signature()) ||
		decl.Recv != nil && (j.isDeclaredByInterface(fn) || isFieldAccessor(j.pass.TypesInfo, decl)) {
		return
	}
	j.pass.Reportf(decl.Name.Pos(), "%s", message)
}

// judgeInterfaces judges the methods of each interface decl declares: they name what their implementations do, which
// the interface exempts from the rule.
func (j *judge) judgeInterfaces(decl *ast.GenDecl, path string) {
	for _, spec := range decl.Specs {
		spec, ok := spec.(*ast.TypeSpec)
		if !ok {
			continue
		}
		iface, ok := spec.Type.(*ast.InterfaceType)
		if !ok {
			continue
		}
		for _, field := range iface.Methods.List {
			for _, ident := range field.Names {
				fn, ok := j.pass.TypesInfo.Defs[ident].(*types.Func)
				if !ok {
					continue
				}
				if message := j.describeFault(ident.Name, false, fn.Signature()); message != "" &&
					!j.kept.holds(ident.Name, path) {
					j.pass.Reportf(ident.Pos(), "%s", message)
				}
			}
		}
	}
}

// describeFault returns what is wrong with a function's name, or "" when nothing is. bare is a function no type
// declares, and sig its signature, nil when it is unknown, as a query's is.
func (r rule) describeFault(name string, bare bool, sig *types.Signature) string {
	words := splitWords(name)
	if len(words) == 0 {
		return ""
	}
	if bare && words[len(words)-1] == "of" {
		return name + " is a bare xOf: make it a method of what it reads, or begin it with the verb that says what " +
			"it does"
	}
	first := words[0]
	switch r.lexicon.classify(first) {
	case acting:
		return ""
	case asking:
		if sig == nil || returnsBool(sig) {
			return ""
		}
		return fmt.Sprintf("%s begins with %q, which asks a yes/no question, but returns neither a bool nor a bool "+
			"and an error", name, first)
	case vague:
		return fmt.Sprintf("%s begins with %q, which names no action: begin with the verb that says what it does",
			name, first)
	case unlisted:
	}
	return fmt.Sprintf("%s does not begin with a verb from tools/lint/verbs.txt: name what it does, to what", name)
}

// returnsBool reports whether sig returns a bool, or a bool and an error: the answer to a question that asking may
// fail to get, such as one a database holds.
func returnsBool(sig *types.Signature) bool {
	results := sig.Results()
	if results.Len() == 0 || results.Len() > 2 ||
		results.Len() == 2 && !types.Identical(results.At(1).Type(), types.Universe.Lookup("error").Type()) {
		return false
	}
	basic, ok := results.At(0).Type().Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsBoolean != 0
}

// isMandated reports whether the language or go test names decl: init, a main package's main, and a test, benchmark,
// fuzz test or example in a test file.
func isMandated(decl *ast.FuncDecl, pkg string, inTest bool) bool {
	name := decl.Name.Name
	if decl.Recv != nil {
		return name == "_"
	}
	if name == "_" || name == "init" || name == "main" && pkg == "main" {
		return true
	}
	for _, prefix := range []string{"Test", "Benchmark", "Fuzz", "Example"} {
		// go test runs TestXxx, where Xxx does not begin with a lower-case letter.
		if rest, ok := strings.CutPrefix(name, prefix); inTest && ok {
			next, _ := utf8.DecodeRuneInString(rest)
			if rest == "" || !unicode.IsLower(next) {
				return true
			}
		}
	}
	return false
}

// isConstructor reports whether a function named name with signature sig is New, or New followed by the name of the
// type it returns first, by value or pointer: New, NewServer and newServer returning *Server or *server.
func isConstructor(name string, sig *types.Signature) bool {
	rest, ok := strings.CutPrefix(name, "New")
	if !ok {
		rest, ok = strings.CutPrefix(name, "new")
	}
	if !ok || sig.Results().Len() == 0 {
		return false
	}
	result := types.Unalias(sig.Results().At(0).Type())
	if pointer, ok := result.(*types.Pointer); ok {
		result = types.Unalias(pointer.Elem())
	}
	named, ok := result.(*types.Named)
	return ok && (rest == "" || lowerFirst(rest) == lowerFirst(named.Obj().Name()))
}

func lowerFirst(name string) string {
	first, size := utf8.DecodeRuneInString(name)
	return string(unicode.ToLower(first)) + name[size:]
}

// isDeclaredByInterface reports whether fn, a method, is one of an interface its receiver's type implements, by value
// or pointer: one in the universe (error), the package or one it imports. A method of a generic type is not judged
// against interfaces, since implementing one is undefined for a type its parameters leave open.
func (j *judge) isDeclaredByInterface(fn *types.Func) bool {
	recv := types.Unalias(fn.Signature().Recv().Type())
	if pointer, ok := recv.(*types.Pointer); ok {
		recv = types.Unalias(pointer.Elem())
	}
	named, ok := recv.(*types.Named)
	if !ok || named.TypeParams().Len() > 0 {
		return false
	}
	if j.interfaces == nil {
		j.interfaces = collectInterfaces(j.pass.Pkg)
	}
	for _, iface := range j.interfaces[fn.Name()] {
		if types.Implements(named, iface) || types.Implements(types.NewPointer(named), iface) {
			return true
		}
	}
	return false
}

// collectInterfaces maps each method name to the interfaces that declare it: the universe's error, and the named
// interfaces, generic ones aside, that pkg or a package it imports, directly or through another, declares at its top
// level. An import's import counts, since a type implements fmt.Stringer for fmt's sake in a package that never
// names fmt.
func collectInterfaces(pkg *types.Package) map[string][]*types.Interface {
	byMethod := map[string][]*types.Interface{}
	add := func(s *types.Scope) {
		for _, name := range s.Names() {
			typeName, ok := s.Lookup(name).(*types.TypeName)
			if !ok {
				continue
			}
			named, ok := types.Unalias(typeName.Type()).(*types.Named)
			if !ok || named.TypeParams().Len() > 0 {
				continue
			}
			iface, ok := named.Underlying().(*types.Interface)
			if !ok || !iface.IsMethodSet() {
				continue
			}
			for method := range iface.Methods() {
				byMethod[method.Name()] = append(byMethod[method.Name()], iface)
			}
		}
	}
	add(types.Universe)
	seen := map[*types.Package]bool{pkg: true}
	for queue := []*types.Package{pkg}; len(queue) > 0; queue = queue[1:] {
		add(queue[0].Scope())
		for _, imported := range queue[0].Imports() {
			if !seen[imported] {
				seen[imported] = true
				queue = append(queue, imported)
			}
		}
	}
	return byMethod
}

// isFieldAccessor reports whether decl, a method, takes no argument and only returns a field of its receiver, or of
// a field's: the Go accessor, which is named for the field it reads.
func isFieldAccessor(info *types.Info, decl *ast.FuncDecl) bool {
	if decl.Type.Params.NumFields() != 0 || decl.Body == nil || len(decl.Body.List) != 1 ||
		len(decl.Recv.List[0].Names) != 1 {
		return false
	}
	ret, ok := decl.Body.List[0].(*ast.ReturnStmt)
	if !ok || len(ret.Results) != 1 {
		return false
	}
	expr, selected := ret.Results[0], false
	for {
		sel, ok := expr.(*ast.SelectorExpr)
		if !ok {
			break
		}
		if selection := info.Selections[sel]; selection == nil || selection.Kind() != types.FieldVal {
			return false
		}
		expr, selected = sel.X, true
	}
	ident, ok := expr.(*ast.Ident)
	return ok && selected && info.Uses[ident] != nil && info.Uses[ident] == info.Defs[decl.Recv.List[0].Names[0]]
}
