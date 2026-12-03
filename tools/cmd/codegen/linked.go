package main

import (
	"errors"
	"fmt"
	"path"
	"slices"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"
)

// writeGoLinked writes one package, all, that imports the generated packages of the files buf asks for: a tool that
// reads their descriptors from the protobuf registry, such as the content analyzer, imports it to link them all, and a
// new package joins it when it is generated. The files share their first path element (api), under which all sits in
// the output directory, which need not hold the packages it imports; prefix is the output directory's import path.
func writeGoLinked(gen *protogen.Plugin, files []*protogen.File, prefix string) error {
	if prefix == "" {
		return errors.New("go-linked needs go_package_prefix, the import path of its output directory")
	}
	var root string
	var imports []protogen.GoImportPath
	for _, f := range files {
		first, _, _ := strings.Cut(f.Desc.Path(), "/")
		if root != "" && first != root {
			return fmt.Errorf("go-linked: %s is outside %s/; run it over one tree of the schema", f.Desc.Path(), root)
		}
		root = first
		imports = append(imports, f.GoImportPath)
	}
	if root == "" {
		return nil
	}
	dir := path.Join(root, "all")
	g := gen.NewGeneratedFile(dir+"/all.codegen.go", protogen.GoImportPath(prefix+"/"+dir))
	g.P(formatHeader("//"))
	g.P()
	g.P("// Package all imports every generated Go package of ", root, "/, so that importing it links their descriptors")
	g.P("// into the protobuf registry.")
	g.P("package all")
	slices.Sort(imports)
	for _, path := range slices.Compact(imports) {
		g.Import(path)
	}
	return nil
}
