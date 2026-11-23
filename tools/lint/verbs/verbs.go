// Package verbs holds rule 1 of proposal 0029: a function's name begins with a verb from tools/lint/verbs.txt, so it
// says what the function does. A reader of the call site learns from the name what a comment would otherwise have to
// say, and the file a name belongs in follows from its words.
package verbs

import (
	"errors"
	"fmt"
	"go/ast"
	"go/types"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// Analyzer reports a function whose name does not begin with a verb from tools/lint/verbs.txt.
var Analyzer = newAnalyzer(lint.LexiconText, lint.KeptText)

type rule struct {
	lexicon lint.Lexicon
	kept    lint.Kept
}

func parseRule(lexiconText, keptText string) (rule, error) {
	l, lexiconErr := lint.ParseLexicon(lexiconText)
	k, keptErr := lint.ParseKept(keptText)
	return rule{lexicon: l, kept: k}, errors.Join(lexiconErr, keptErr)
}

// newAnalyzer takes the lists' text, so that a test can hand it kept names of its own.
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

type judge struct {
	rule
	pass *analysis.Pass
	// interfaces is filled when a method's name first fails, since most packages' names never need it.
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
				j.judgeFuncVars(decl, path)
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
	message := j.describeFault(name, decl.Recv != nil, fn.Signature())
	if message == "" || j.kept.Holds(name, path) {
		return
	}
	if decl.Recv == nil && isConstructor(name, fn.Signature()) ||
		decl.Recv != nil && (isLookedUpByName(fn) || j.isDeclaredByInterface(fn) ||
			isFieldAccessor(j.pass.TypesInfo, decl)) {
		return
	}
	j.pass.Reportf(decl.Name.Pos(), "%s", message)
}

// judgeInterfaces judges the methods an interface declares where it declares them: they name what each
// implementation does, and the implementations are exempt, so a name judged nowhere else is judged here.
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
				if message := j.describeFault(ident.Name, true, fn.Signature()); message != "" &&
					!j.kept.Holds(ident.Name, path) {
					j.pass.Reportf(ident.Pos(), "%s", message)
				}
			}
		}
	}
}

// judgeFuncVars judges a package variable a function literal initializes as the function it is, so that var chatOf =
// func(...) is no way around the rule.
func (j *judge) judgeFuncVars(decl *ast.GenDecl, path string) {
	for _, spec := range decl.Specs {
		spec, ok := spec.(*ast.ValueSpec)
		if !ok || len(spec.Values) != len(spec.Names) {
			continue
		}
		for i, ident := range spec.Names {
			lit, ok := spec.Values[i].(*ast.FuncLit)
			if !ok || ident.Name == "_" {
				continue
			}
			sig, ok := j.pass.TypesInfo.TypeOf(lit).(*types.Signature)
			if !ok {
				continue
			}
			if message := j.describeFault(ident.Name, false, sig); message != "" && !j.kept.Holds(ident.Name, path) &&
				!isConstructor(ident.Name, sig) {
				j.pass.Reportf(ident.Pos(), "%s", message)
			}
		}
	}
}

// describeFault returns "" for a sound name. A method that ends in Of is no bare xOf, as its receiver says what it
// is of. sig is nil for a sqlc query, whose result the rule cannot see.
func (r rule) describeFault(name string, method bool, sig *types.Signature) string {
	words := splitWords(name)
	if len(words) == 0 {
		return ""
	}
	if !method && words[len(words)-1] == "of" {
		return name + " is a bare xOf: make it a method of what it reads, or begin it with the verb that says what " +
			"it does"
	}
	first := words[0]
	switch sense := r.lexicon.Classify(first); {
	case sense == lint.Acting, sense == lint.Asking && (sig == nil || returnsBool(sig)):
		return ""
	case sense == lint.Asking:
		return fmt.Sprintf("%s begins with %q, which asks a yes/no question, but returns neither a bool nor a bool "+
			"and an error", name, first)
	case sense == lint.Vague:
		return fmt.Sprintf("%s begins with %q, which names no action: begin with the verb that says what it does",
			name, first)
	}
	return fmt.Sprintf("%s does not begin with a verb from tools/lint/verbs.txt: name what it does, to what", name)
}

// returnsBool takes a bool and an error as an answer too, since asking a database may fail.
func returnsBool(sig *types.Signature) bool {
	results := sig.Results()
	if results.Len() == 0 || results.Len() > 2 ||
		results.Len() == 2 && !types.Identical(results.At(1).Type(), types.Universe.Lookup("error").Type()) {
		return false
	}
	basic, ok := results.At(0).Type().Underlying().(*types.Basic)
	return ok && basic.Info()&types.IsBoolean != 0
}

// isMandated reports the names the language and go test choose, which no rename can change.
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

// isConstructor reports Go's constructor names, New and NewT, where T, the type returned first, says what is made.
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

// lookedUpByName are the methods fmt and errors call on any value by name and signature, so a type implements them
// whether or not its package imports either: renaming one would change what fmt prints or errors finds.
var lookedUpByName = map[string][]string{
	"String":   {"func() string"},
	"GoString": {"func() string"},
	"Format":   {"func(fmt.State, rune)"},
	"Unwrap":   {"func() error", "func() []error"},
	"As":       {"func(any) bool", "func(interface{}) bool"},
}

func isLookedUpByName(fn *types.Func) bool {
	sig := fn.Signature()
	unnamed := types.NewSignatureType(nil, nil, nil, stripNames(sig.Params()), stripNames(sig.Results()), sig.Variadic())
	return slices.Contains(lookedUpByName[fn.Name()], types.TypeString(unnamed, (*types.Package).Path))
}

func stripNames(tuple *types.Tuple) *types.Tuple {
	var vars []*types.Var
	for v := range tuple.Variables() {
		vars = append(vars, types.NewParam(v.Pos(), v.Pkg(), "", v.Type()))
	}
	return types.NewTuple(vars...)
}

// isDeclaredByInterface leaves out a generic receiver, since types.Implements is undefined for a type its parameters
// leave open.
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

// collectInterfaces leaves out generic interfaces, for which types.Implements is undefined, and an import's imports:
// over this repository those exempted no method that direct imports did not.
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
	add(pkg.Scope())
	for _, imported := range pkg.Imports() {
		add(imported.Scope())
	}
	return byMethod
}

// isFieldAccessor reports Go's accessor, which takes nothing and returns a field of its receiver (or a field's): Go
// names it for the field, a noun.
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
