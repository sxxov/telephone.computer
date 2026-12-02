// Package files holds rule 2 of proposal 0029: a file holds what carries its words, so a reader who knows what a
// name says knows which file it is in, and a name that fits no file asks for a new one, never a line count.
package files

import (
	"fmt"
	"go/ast"
	"go/build"
	"go/token"
	"go/types"
	"io"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// Analyzer reports a top-level name that does not carry every word of its file's name.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "files",
	Doc: "reports a top-level name that does not carry the words of its file's name, in any order and either " +
		"number, less the package's name: room_id.go holds what names a room and an id",
	Run: func(pass *analysis.Pass) (any, error) {
		(&judge{pass: pass, interfaces: lint.NewInterfaces(pass.Pkg)}).judgePackage()
		return nil, nil
	},
})

type judge struct {
	pass       *analysis.Pass
	interfaces *lint.Interfaces
	// users holds the files that use each object, outside tests; it is filled when a name first fails.
	users map[types.Object][]*token.File
}

// A name is a top-level name with the words it carries: its own, and those of the type it belongs to.
type name struct {
	ident *ast.Ident
	words []string
	// owner is the type whose words the name carries besides its own, if any.
	owner *types.TypeName
}

func (j *judge) judgePackage() {
	pkg := findPackageName(j.pass.Pkg)
	for _, file := range j.pass.Files {
		if !scope.IsCodeFile(j.pass, file) {
			continue
		}
		tokenFile := j.pass.Fset.File(file.Pos())
		base := filepath.Base(tokenFile.Name())
		words := splitFileName(base, pkg, hasBuildConstraint(file))
		if len(words) == 0 {
			continue
		}
		for _, decl := range file.Decls {
			for _, name := range j.collectNames(decl) {
				missing := findMissing(words, name.words)
				if len(missing) == 0 || j.isExempt(name, tokenFile) {
					continue
				}
				j.pass.Reportf(name.ident.Pos(), "%s does not carry %s of %s: rename it, or move it to the file its "+
					"words name", name.ident.Name, strings.Join(missing, " and "), base)
			}
		}
	}
}

// findPackageName returns a command's folder, which names what go build makes of it, as main names none.
func findPackageName(pkg *types.Package) string {
	if pkg.Name() == "main" {
		return path.Base(pkg.Path())
	}
	return pkg.Name()
}

// splitFileName returns the words a file's names carry: its name's, less the package's own, a build constraint's
// GOOS and GOARCH, main, which names a command's entry point, and the other of a file a constraint keeps for the
// systems its siblings leave out.
func splitFileName(base, pkg string, constrained bool) []string {
	parts := strings.Split(strings.TrimSuffix(base, ".go"), "_")
	for len(parts) > 1 && (isConstraint(strings.Join(parts, "_")+".go") || constrained && parts[len(parts)-1] == "other") {
		parts = parts[:len(parts)-1]
	}
	var words []string
	for _, part := range parts {
		for _, word := range lint.SplitWords(part) {
			if word != pkg && word != "main" && !slices.Contains(words, word) {
				words = append(words, word)
			}
		}
	}
	return words
}

// isConstraint asks go/build, which alone knows every GOOS and GOARCH, whether the name alone keeps the file out of a
// build for neither.
func isConstraint(base string) bool {
	ctx := build.Context{GOOS: "none", GOARCH: "none", Compiler: "gc", JoinPath: path.Join,
		OpenFile: func(string) (io.ReadCloser, error) { return io.NopCloser(strings.NewReader("package p\n")), nil }}
	match, err := ctx.MatchFile("", base)
	return err == nil && !match
}

// collectNames returns each name decl declares: a method carries its receiver's words, a constant of a block under
// one named type that type's, and a New… function its result's.
func (j *judge) collectNames(decl ast.Decl) []name {
	switch decl := decl.(type) {
	case *ast.FuncDecl:
		fn, ok := j.pass.TypesInfo.Defs[decl.Name].(*types.Func)
		if !ok || decl.Name.Name == "init" || decl.Name.Name == "main" && j.pass.Pkg.Name() == "main" {
			return nil
		}
		words := lint.SplitWords(decl.Name.Name)
		var owner *types.TypeName
		if sig := fn.Signature(); sig.Recv() != nil {
			owner = findTypeName(sig.Recv().Type())
		} else if len(words) > 0 && words[0] == "new" && sig.Results().Len() > 0 {
			owner = findTypeName(sig.Results().At(0).Type())
		}
		return []name{newName(decl.Name, owner)}
	case *ast.GenDecl:
		owner := j.findBlockType(decl)
		var names []name
		for _, spec := range decl.Specs {
			var idents []*ast.Ident
			switch spec := spec.(type) {
			case *ast.TypeSpec:
				idents = []*ast.Ident{spec.Name}
			case *ast.ValueSpec:
				idents = spec.Names
			}
			for _, ident := range idents {
				if ident.Name != "_" {
					names = append(names, newName(ident, owner))
				}
			}
		}
		return names
	}
	return nil
}

func newName(ident *ast.Ident, owner *types.TypeName) name {
	words := lint.SplitWords(ident.Name)
	if owner != nil {
		words = append(words, lint.SplitWords(owner.Name())...)
	}
	return name{ident: ident, words: words, owner: owner}
}

// findBlockType returns the named type every constant of a const block has, whose members an enum's are.
func (j *judge) findBlockType(decl *ast.GenDecl) *types.TypeName {
	if decl.Tok != token.CONST {
		return nil
	}
	var owner *types.TypeName
	for _, spec := range decl.Specs {
		for _, ident := range spec.(*ast.ValueSpec).Names {
			constant, ok := j.pass.TypesInfo.Defs[ident].(*types.Const)
			if !ok {
				return nil
			}
			this := findTypeName(constant.Type())
			if this == nil || owner != nil && this != owner {
				return nil
			}
			owner = this
		}
	}
	return owner
}

func findTypeName(t types.Type) *types.TypeName {
	t = types.Unalias(t)
	if pointer, ok := t.(*types.Pointer); ok {
		t = types.Unalias(pointer.Elem())
	}
	if named, ok := t.(*types.Named); ok {
		return named.Obj()
	}
	return nil
}

// isExempt passes what the file's other names already explain: a constant of an enum whose type the file declares, a
// method an interface named, and an unexported name no other file uses but its tests.
func (j *judge) isExempt(n name, file *token.File) bool {
	obj := j.pass.TypesInfo.Defs[n.ident]
	if _, ok := obj.(*types.Const); ok && n.owner != nil && j.pass.Fset.File(n.owner.Pos()) == file {
		return true
	}
	if fn, ok := obj.(*types.Func); ok && fn.Signature().Recv() != nil && j.interfaces.Declares(fn) {
		return true
	}
	if obj == nil || obj.Exported() {
		return false
	}
	if j.users == nil {
		j.users = j.collectUsers()
	}
	return !slices.ContainsFunc(j.users[obj], func(user *token.File) bool { return user != file })
}

func (j *judge) collectUsers() map[types.Object][]*token.File {
	users := map[types.Object][]*token.File{}
	for ident, obj := range j.pass.TypesInfo.Uses {
		file := j.pass.Fset.File(ident.Pos())
		if file != nil && !strings.HasSuffix(file.Name(), "_test.go") && !slices.Contains(users[obj], file) {
			users[obj] = append(users[obj], file)
		}
	}
	return users
}

// findMissing returns the file's words that carried lacks. A word matches its plural, as ids.go holds an ID.
func findMissing(file, carried []string) []string {
	var missing []string
	for _, want := range file {
		if !slices.ContainsFunc(carried, func(word string) bool { return isSameWord(want, word) }) {
			missing = append(missing, fmt.Sprintf("%q", want))
		}
	}
	return missing
}

// isSameWord reads err as error, as Go spells an error value, so errors.go holds ErrClosed.
func isSameWord(a, b string) bool {
	a, b = spellOut(a), spellOut(b)
	if len(a) > len(b) {
		a, b = b, a
	}
	return a == b || b == a+"s" || b == a+"es" ||
		strings.HasSuffix(a, "y") && b == strings.TrimSuffix(a, "y")+"ies"
}

func spellOut(word string) string {
	if word == "err" {
		return "error"
	}
	return word
}

func hasBuildConstraint(file *ast.File) bool {
	for _, group := range file.Comments {
		if group.Pos() > file.Package {
			break
		}
		for _, comment := range group.List {
			if strings.HasPrefix(comment.Text, "//go:build ") {
				return true
			}
		}
	}
	return false
}
