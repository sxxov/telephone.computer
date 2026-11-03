package digest

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"strconv"
	"strings"
	"testing"
)

// The Domain constants this package declares have different values.
func TestEveryDomainIsDeclaredOnce(t *testing.T) {
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	declared := map[string]string{}
	for _, entry := range entries {
		fileName := entry.Name()
		if !strings.HasSuffix(fileName, ".go") || strings.HasSuffix(fileName, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), fileName, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range file.Decls {
			gen, ok := decl.(*ast.GenDecl)
			if !ok || gen.Tok != token.CONST {
				continue
			}
			for _, spec := range gen.Specs {
				spec := spec.(*ast.ValueSpec)
				if typ, ok := spec.Type.(*ast.Ident); !ok || typ.Name != "Domain" {
					continue
				}
				for i, name := range spec.Names {
					value, err := strconv.Unquote(spec.Values[i].(*ast.BasicLit).Value)
					if err != nil {
						t.Fatal(err)
					}
					declared[name.Name] = value
				}
			}
		}
	}
	values := map[string]string{}
	for name, value := range declared {
		if other, ok := values[value]; ok {
			t.Errorf("%s and %s share the domain %q", name, other, value)
		}
		values[value] = name
	}
	if len(declared) == 0 {
		t.Fatal("no Domain constant found: the test reads the wrong files")
	}
}
