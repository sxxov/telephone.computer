package main

import (
	"path"
	"strconv"

	"google.golang.org/protobuf/compiler/protogen"
)

var (
	goContext = protogen.GoImportPath("context")
	goErrors  = protogen.GoImportPath("errors")
	goFmt     = protogen.GoImportPath("fmt")
	goProto   = protogen.GoImportPath("google.golang.org/protobuf/proto")
)

// golang writes the core's dispatcher, one file per Go package: an interface per service, and Call and Subscribe,
// which the app bindings use to reach any method by its procedure name with encoded messages. Beside it go the
// enums' stored names (storedNames).
func golang(gen *protogen.Plugin, files []*protogen.File) error {
	if _, err := newAPI(files); err != nil {
		return err
	}
	byPackage := map[protogen.GoImportPath][]*protogen.Service{}
	var order []*protogen.File
	for _, f := range files {
		if len(f.Services) == 0 {
			continue
		}
		if byPackage[f.GoImportPath] == nil {
			order = append(order, f)
		}
		byPackage[f.GoImportPath] = append(byPackage[f.GoImportPath], f.Services...)
	}
	for _, f := range order {
		dispatcher(gen.NewGeneratedFile(path.Dir(f.Desc.Path())+"/dispatch.codegen.go", f.GoImportPath),
			f.GoPackageName, byPackage[f.GoImportPath])
	}
	storedNames(gen, files)
	return nil
}

func dispatcher(g *protogen.GeneratedFile, pkg protogen.GoPackageName, services []*protogen.Service) {
	g.P(header("//"))
	g.P()
	g.P("package ", pkg)
	g.P()
	unary, streams := interfaces(g, services)
	entrypoints(g, unary, streams)
	codecs(g, len(streams) > 0)
}

// interfaces writes API, an interface per service and the procedure names, and returns the unary and streaming methods.
func interfaces(g *protogen.GeneratedFile, services []*protogen.Service) (unary, streams []*protogen.Method) {
	ctx := g.QualifiedGoIdent(goContext.Ident("Context"))
	g.P("// API is every service of this package. The core implements it once; the apps reach it through Call and Subscribe.")
	g.P("type API interface {")
	for _, s := range services {
		g.P(s.GoName)
	}
	g.P("}")
	for _, s := range services {
		g.P()
		g.P(s.Comments.Leading, "type ", s.GoName, " interface {")
		for _, m := range s.Methods {
			if m.Desc.IsStreamingServer() {
				streams = append(streams, m)
				g.P(m.Comments.Leading, m.GoName, "(ctx ", ctx, ", req *", m.Input.GoIdent, ", send func(*", m.Output.GoIdent,
					") error) error")
			} else {
				unary = append(unary, m)
				g.P(m.Comments.Leading, m.GoName, "(ctx ", ctx, ", req *", m.Input.GoIdent, ") (*", m.Output.GoIdent, ", error)")
			}
		}
		g.P("}")
	}
	g.P()
	g.P("// The procedure names of Call and Subscribe, as Connect spells them.")
	g.P("const (")
	for _, s := range services {
		for _, m := range s.Methods {
			g.P(s.GoName, m.GoName, "Procedure = ", strconv.Quote(procedure(m)))
		}
	}
	g.P(")")
	return unary, streams
}

// entrypoints writes Call and Subscribe, which find a method by its procedure name.
func entrypoints(g *protogen.GeneratedFile, unary, streams []*protogen.Method) {
	ctx := g.QualifiedGoIdent(goContext.Ident("Context"))
	g.P()
	g.P("// ErrUnknownProcedure is the error for a procedure name that no method of the right kind has.")
	g.P("var ErrUnknownProcedure = ", goErrors.Ident("New"), "(\"unknown procedure\")")
	g.P()
	g.P("// Call runs a unary method of api: it decodes request, calls the method and encodes its answer.")
	g.P("func Call(ctx ", ctx, ", api API, procedure string, request []byte) ([]byte, error) {")
	g.P("switch procedure {")
	for _, m := range unary {
		g.P("case ", m.Parent.GoName, m.GoName, "Procedure:")
		g.P("return unary(ctx, request, &", m.Input.GoIdent, "{}, api.", m.GoName, ")")
	}
	g.P("}")
	g.P("return nil, ", goFmt.Ident("Errorf"), "(\"%w %s\", ErrUnknownProcedure, procedure)")
	g.P("}")
	g.P()
	g.P("// Subscribe runs a streaming method of api, passing each encoded update to send, and returns when the method does.")
	g.P("func Subscribe(ctx ", ctx, ", api API, procedure string, request []byte, send func([]byte) error) error {")
	g.P("switch procedure {")
	for _, m := range streams {
		g.P("case ", m.Parent.GoName, m.GoName, "Procedure:")
		g.P("return stream(ctx, request, &", m.Input.GoIdent, "{}, api.", m.GoName, ", send)")
	}
	g.P("}")
	g.P("return ", goFmt.Ident("Errorf"), "(\"%w %s\", ErrUnknownProcedure, procedure)")
	g.P("}")
}

// codecs writes the generic helpers Call and Subscribe use; stream only when a method streams.
func codecs(g *protogen.GeneratedFile, streaming bool) {
	ctx, msg := g.QualifiedGoIdent(goContext.Ident("Context")), g.QualifiedGoIdent(goProto.Ident("Message"))
	g.P()
	g.P("func unary[Req, Res ", msg, "](ctx ", ctx, ", b []byte, req Req, method func(", ctx,
		", Req) (Res, error)) ([]byte, error) {")
	g.P("if err := ", goProto.Ident("Unmarshal"), "(b, req); err != nil {")
	g.P("return nil, ", goFmt.Ident("Errorf"), "(\"decode %T: %w\", req, err)")
	g.P("}")
	g.P("res, err := method(ctx, req)")
	g.P("if err != nil {")
	g.P("return nil, err")
	g.P("}")
	g.P("return ", goProto.Ident("Marshal"), "(res)")
	g.P("}")
	if !streaming {
		return
	}
	g.P()
	g.P("func stream[Req, Res ", msg, "](ctx ", ctx, ", b []byte, req Req, method func(", ctx,
		", Req, func(Res) error) error, send func([]byte) error) error {")
	g.P("if err := ", goProto.Ident("Unmarshal"), "(b, req); err != nil {")
	g.P("return ", goFmt.Ident("Errorf"), "(\"decode %T: %w\", req, err)")
	g.P("}")
	g.P("return method(ctx, req, func(res Res) error {")
	g.P("b, err := ", goProto.Ident("Marshal"), "(res)")
	g.P("if err != nil {")
	g.P("return err")
	g.P("}")
	g.P("return send(b)")
	g.P("})")
	g.P("}")
}
