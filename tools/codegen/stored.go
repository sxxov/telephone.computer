package main

import (
	"path"
	"strconv"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"
)

var goDriver = protogen.GoImportPath("database/sql/driver")

// listStoredEnums is every enum a file declares, nested ones included.
func listStoredEnums(f *protogen.File) []*protogen.Enum {
	enums := f.Enums
	_ = visitMessages(f.Messages, func(m *protogen.Message) error {
		enums = append(enums, m.Enums...)
		return nil
	})
	return enums
}

// formatStoredName returns the name a row stores a case as: its lower-case name without the enum's prefix (RFC 8.2).
// The CHECKs in enums.sql list these names, and each enum's generated Value and Scan convert to and from them.
func formatStoredName(e *protogen.Enum, v *protogen.EnumValue) string {
	return strings.ToLower(formatCaseName(e, v))
}

// generateStoredNames writes enums.codegen.go beside each Go package's enums: Value and Scan for each enum, so the rows
// sqlc generates carry the enum (sqlc.yaml's overrides) and no store maps one by hand. The zero value has no stored
// name.
func generateStoredNames(gen *protogen.Plugin, files []*protogen.File) {
	written := map[protogen.GoImportPath]*protogen.GeneratedFile{}
	for _, f := range files {
		for _, e := range listStoredEnums(f) {
			g := written[f.GoImportPath]
			if g == nil {
				g = gen.NewGeneratedFile(path.Dir(f.Desc.Path())+"/enums.codegen.go", f.GoImportPath)
				writeStoredHelpers(g, f.GoPackageName)
				written[f.GoImportPath] = g
			}
			names := strings.ToLower(e.GoIdent.GoName[:1]) + e.GoIdent.GoName[1:] + "Stored"
			g.P()
			g.P("// ", names, " is each ", e.GoIdent.GoName, " case's stored name, as the CHECK in enums.sql lists them.")
			g.P("var ", names, " = map[", e.GoIdent, "]string{")
			for _, v := range listCases(e) {
				g.P(v.GoIdent, ": ", strconv.Quote(formatStoredName(e, v)), ",")
			}
			g.P("}")
			g.P()
			g.P("// Value is x's stored name.")
			g.P("func (x ", e.GoIdent, ") Value() (", goDriver.Ident("Value"), ", error) { return storedValue(x, ", names, ") }")
			g.P()
			g.P("// Scan sets x from its stored name.")
			g.P("func (x *", e.GoIdent, ") Scan(src any) error { return scanStored(x, src, ", names, ") }")
		}
	}
}

// writeStoredHelpers starts an enums.codegen.go with the conversions every enum's Value and Scan share.
func writeStoredHelpers(g *protogen.GeneratedFile, pkg protogen.GoPackageName) {
	errorf := goFmt.Ident("Errorf")
	g.P(formatHeader("//"))
	g.P()
	g.P("package ", pkg)
	g.P()
	g.P("// storedValue is x's stored name, the name a row stores x as. The zero value has none.")
	g.P("func storedValue[E ~int32](x E, names map[E]string) (", goDriver.Ident("Value"), ", error) {")
	g.P("if name, ok := names[x]; ok {")
	g.P("return name, nil")
	g.P("}")
	g.P("return nil, ", errorf, "(\"%T %d has no stored name\", x, x)")
	g.P("}")
	g.P()
	g.P("// scanStored sets x from the stored name in src.")
	g.P("func scanStored[E ~int32](x *E, src any, names map[E]string) error {")
	g.P("var name string")
	g.P("switch src := src.(type) {")
	g.P("case string:")
	g.P("name = src")
	g.P("case []byte:")
	g.P("name = string(src)")
	g.P("default:")
	g.P("return ", errorf, "(\"scan %T into %T: want a stored name\", src, *x)")
	g.P("}")
	g.P("for e, n := range names {")
	g.P("if n == name {")
	g.P("*x = e")
	g.P("return nil")
	g.P("}")
	g.P("}")
	g.P("return ", errorf, "(\"%q is no stored name of %T\", name, *x)")
	g.P("}")
}
