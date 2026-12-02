// Package packages holds rule 3 of proposal 0029: a package's name is one word, and a compound is a missing directory
// level, so the tree says what the name would have run together; and the package's main file, named for it, holds its
// doc, so a reader opens one file to learn what the package is for.
package packages

import (
	"errors"
	"fmt"
	"go/ast"
	"path"
	"path/filepath"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// Analyzer reports a package named by no word of tools/lint/packages.txt, one without its main file, a doc.go, and a
// package doc outside the main file.
var Analyzer = scope.Confine(newAnalyzer(lint.PackagesText))

// newAnalyzer takes the list's text, so that a test can hand it words of its own.
func newAnalyzer(text string) *analysis.Analyzer {
	words, err := parseWords(text)
	return &analysis.Analyzer{
		Name: "packages",
		Doc: "reports a package whose name is no word of tools/lint/packages.txt, which a compound never is, a " +
			"package without its main file <pkg>.go, a doc.go, and a package doc outside the main file",
		Run: func(pass *analysis.Pass) (any, error) {
			if err != nil {
				return nil, err
			}
			judgePackage(pass, words)
			return nil, nil
		},
	}
}

// parseWords refuses a line that is not one lower-case word, and a word listed twice.
func parseWords(text string) (map[string]bool, error) {
	words := map[string]bool{}
	var problems []error
	for i, line := range strings.Split(text, "\n") {
		word, _, _ := strings.Cut(line, "#")
		word = strings.TrimSpace(word)
		switch {
		case word == "":
		case strings.ContainsFunc(word, func(r rune) bool { return (r < 'a' || r > 'z') && (r < '0' || r > '9') }):
			problems = append(problems, fmt.Errorf("packages.txt:%d: %q is not one lower-case word", i+1, word))
		case words[word]:
			problems = append(problems, fmt.Errorf("packages.txt:%d: %q is listed twice", i+1, word))
		default:
			words[word] = true
		}
	}
	return words, errors.Join(problems...)
}

func judgePackage(pass *analysis.Pass, words map[string]bool) {
	var code []*ast.File
	for _, file := range pass.Files {
		if scope.IsCodeFile(pass, file) {
			code = append(code, file)
		}
	}
	if len(code) == 0 {
		return
	}
	name, what, mainBase := pass.Pkg.Name(), "package", pass.Pkg.Name()+".go"
	if name == "main" {
		name, what, mainBase = path.Base(pass.Pkg.Path()), "command", "main.go"
	}
	var main *ast.File
	for _, file := range code {
		base := filepath.Base(pass.Fset.File(file.Pos()).Name())
		switch {
		case base == mainBase:
			main = file
		case base == "doc.go":
			pass.Reportf(file.Name.Pos(), "doc.go: the package doc goes in %s, its main file", mainBase)
		case file.Doc != nil:
			pass.Reportf(file.Doc.Pos(), "the package doc goes in %s, its main file", mainBase)
		}
	}
	if main == nil {
		main = code[0]
		pass.Reportf(main.Name.Pos(), "%s %s has no main file %s, which holds its doc", what, name, mainBase)
	}
	if subject, ok := strings.CutSuffix(name, "test"); ok && subject != "" {
		pass.Reportf(main.Name.Pos(), "%s %s tests %s: its helpers go in a harness package named for the stand-in "+
			"it plays", what, name, subject)
	} else if !words[name] {
		pass.Reportf(main.Name.Pos(), "%s %s is no word of tools/lint/packages.txt: if it runs words together, make "+
			"each a directory level; if it is one word, add it there", what, name)
	}
}
