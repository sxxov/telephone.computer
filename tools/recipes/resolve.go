package main

import (
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path"
	"regexp"
	"strings"
)

const skillsDir = ".claude/skills"

// resolve says why n does not exist in fsys, or returns nil when it does. tasks are mise.toml's task names.
func resolve(fsys fs.FS, n name, tasks map[string]bool) error {
	if n.target == ".." || strings.HasPrefix(n.target, "../") {
		return errors.New("is outside the repository")
	}
	switch n.kind {
	case taskName:
		if !tasks[n.target] {
			return errors.New("is not a task in mise.toml")
		}
	case recipeName:
		if _, err := fs.Stat(fsys, path.Join(skillsDir, n.target, "SKILL.md")); err != nil {
			return fmt.Errorf("has no %s/%s/SKILL.md", skillsDir, n.target)
		}
	case symbolName:
		if strings.ContainsAny(n.target, "{*?[") {
			return errors.New("needs one file or Go package before the #, not a glob")
		}
		if err := resolvePath(fsys, n.target); err != nil {
			return err
		}
		return resolveSymbol(fsys, n.target, n.symbol)
	case pathName:
		return resolvePath(fsys, n.target)
	}
	return nil
}

// resolvePath checks a path, a glob (NNNN stands for four digits) or a {a,b} alternation: each must exist or match.
func resolvePath(fsys fs.FS, p string) error {
	for _, q := range expandBraces(p) {
		which := ""
		if q != p {
			which = " (" + q + ")"
		}
		if strings.ContainsAny(q, "*?[") || strings.Contains(q, "NNNN") {
			matches, err := fs.Glob(fsys, strings.ReplaceAll(q, "NNNN", "[0-9][0-9][0-9][0-9]"))
			if err != nil {
				return fmt.Errorf("is not a valid glob%s: %w", which, err)
			}
			if len(matches) == 0 {
				return fmt.Errorf("matches no file%s", which)
			}
			continue
		}
		if _, err := fs.Stat(fsys, q); err != nil {
			return fmt.Errorf("does not exist%s", which)
		}
	}
	return nil
}

// expandBraces expands every {a,b} group in p.
func expandBraces(p string) []string {
	i := strings.IndexByte(p, '{')
	j := strings.IndexByte(p, '}')
	if i < 0 || j < i {
		return []string{p}
	}
	var out []string
	for _, alt := range strings.Split(p[i+1:j], ",") {
		out = append(out, expandBraces(p[:i]+alt+p[j+1:])...)
	}
	return out
}

// resolveSymbol checks that the file or Go package at p declares symbol.
func resolveSymbol(fsys fs.FS, p, symbol string) error {
	info, err := fs.Stat(fsys, p)
	if err != nil {
		return err
	}
	var found bool
	switch {
	case info.IsDir():
		found, err = goPackageDeclares(fsys, p, symbol)
	case strings.HasSuffix(p, ".go"):
		found, err = goFilesDeclare(fsys, []string{p}, symbol)
	default:
		found, err = textDeclares(fsys, p, symbol)
	}
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("does not declare %s", symbol)
	}
	return nil
}

func goPackageDeclares(fsys fs.FS, dir, symbol string) (bool, error) {
	entries, err := fs.ReadDir(fsys, dir)
	if err != nil {
		return false, err
	}
	var files []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".go") && !strings.HasSuffix(e.Name(), "_test.go") {
			files = append(files, path.Join(dir, e.Name()))
		}
	}
	if len(files) == 0 {
		return false, errors.New("is not a Go package")
	}
	return goFilesDeclare(fsys, files, symbol)
}

// goFilesDeclare reports whether the files declare symbol: a func, type, const or var, `Type.Method`, or a struct
// field or interface method as `Type.Member`.
func goFilesDeclare(fsys fs.FS, files []string, symbol string) (bool, error) {
	declared := map[string]bool{}
	for _, p := range files {
		src, err := fs.ReadFile(fsys, p)
		if err != nil {
			return false, err
		}
		f, err := parser.ParseFile(token.NewFileSet(), p, src, parser.SkipObjectResolution)
		if err != nil {
			return false, fmt.Errorf("does not parse: %w", err)
		}
		collect(f, declared)
	}
	return declared[symbol], nil
}

func collect(f *ast.File, into map[string]bool) {
	for _, d := range f.Decls {
		switch d := d.(type) {
		case *ast.FuncDecl:
			if d.Recv != nil && len(d.Recv.List) == 1 {
				into[receiverType(d.Recv.List[0].Type)+"."+d.Name.Name] = true
			} else {
				into[d.Name.Name] = true
			}
		case *ast.GenDecl:
			for _, s := range d.Specs {
				switch s := s.(type) {
				case *ast.TypeSpec:
					into[s.Name.Name] = true
					collectMembers(s.Name.Name, s.Type, into)
				case *ast.ValueSpec:
					for _, n := range s.Names {
						into[n.Name] = true
					}
				}
			}
		}
	}
}

func collectMembers(typeName string, t ast.Expr, into map[string]bool) {
	var fields *ast.FieldList
	switch t := t.(type) {
	case *ast.StructType:
		fields = t.Fields
	case *ast.InterfaceType:
		fields = t.Methods
	default:
		return
	}
	for _, field := range fields.List {
		for _, n := range field.Names {
			into[typeName+"."+n.Name] = true
		}
	}
}

func receiverType(e ast.Expr) string {
	switch e := e.(type) {
	case *ast.StarExpr:
		return receiverType(e.X)
	case *ast.IndexExpr:
		return receiverType(e.X)
	case *ast.IndexListExpr:
		return receiverType(e.X)
	case *ast.Ident:
		return e.Name
	}
	return ""
}

const declKeywords = `func|fun|class|struct|enum|protocol|interface|object|typealias|type|message|service|rpc|` +
	`extension|let|var|val|const|function|def`

// textDeclares reports whether a non-Go file declares the symbol's last segment: a Swift, Kotlin, protobuf or
// TypeScript declaration, or an SQL CREATE.
func textDeclares(fsys fs.FS, p, symbol string) (bool, error) {
	src, err := fs.ReadFile(fsys, p)
	if err != nil {
		return false, err
	}
	last := regexp.QuoteMeta(symbol[strings.LastIndexByte(symbol, '.')+1:])
	decl := regexp.MustCompile(`\b(?:` + declKeywords + `)\s+` + last + `\b|` +
		`(?i:\bcreate\s+(?:virtual\s+)?(?:table|index|view|trigger)\s+(?:if\s+not\s+exists\s+)?` + last + `\b)`)
	return decl.Match(src), nil
}

var taskHeader = regexp.MustCompile(`(?m)^\[tasks\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]`)

// miseTasks returns the task names mise.toml defines.
func miseTasks(fsys fs.FS) (map[string]bool, error) {
	src, err := fs.ReadFile(fsys, "mise.toml")
	if errors.Is(err, fs.ErrNotExist) {
		return map[string]bool{}, nil
	}
	if err != nil {
		return nil, err
	}
	tasks := map[string]bool{}
	for _, m := range taskHeader.FindAllSubmatch(src, -1) {
		tasks[string(m[1])+string(m[2])] = true
	}
	return tasks, nil
}
