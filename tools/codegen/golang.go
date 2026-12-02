package main

import (
	"path"
	"strconv"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"
)

// generateGolang writes the core's dispatcher, one file per Go package: Services, with a field per service; an
// interface per service and its Unimplemented stub; and Call and Subscribe, which the app bindings use to reach any
// method by its procedure name with encoded messages; where a method is observed, Go's side of RowChange's shape, which
// the core's diff engine builds updates with; and the platform host's client, through which the core calls the app.
func generateGolang(gen *protogen.Plugin, files []*protogen.File) error {
	a, err := buildAPI(files)
	if err != nil {
		return err
	}
	byPackage := map[protogen.GoImportPath][]*protogen.Service{}
	hosts := map[protogen.GoImportPath][]*protogen.Service{}
	var order []*protogen.File
	for _, f := range files {
		if len(f.Services) == 0 {
			continue
		}
		if byPackage[f.GoImportPath] == nil && hosts[f.GoImportPath] == nil {
			order = append(order, f)
		}
		for _, s := range f.Services {
			if isHost(s) {
				hosts[f.GoImportPath] = append(hosts[f.GoImportPath], s)
			} else {
				byPackage[f.GoImportPath] = append(byPackage[f.GoImportPath], s)
			}
		}
	}
	for _, f := range order {
		writeDispatcher(gen.NewGeneratedFile(path.Dir(f.Desc.Path())+"/dispatch.codegen.go", f.GoImportPath), a,
			f.GoPackageName, byPackage[f.GoImportPath], hosts[f.GoImportPath])
	}
	return nil
}

func writeDispatcher(g *protogen.GeneratedFile, a *api, pkg protogen.GoPackageName, services, hosts []*protogen.Service) {
	g.P(formatHeader("//"))
	g.P()
	g.P("package ", pkg)
	g.P()
	unary, streams := writeInterfaces(g, services)
	writeUnimplemented(g, services)
	writeEntrypoints(g, unary, streams)
	writeCodecs(g, len(streams) > 0)
	writeObservedResponses(g, a, streams)
	for _, s := range hosts {
		writeHostClient(g, s)
	}
}

// writeHostClient writes the platform host's side in Go: its interface, which the core calls, its procedure names, and
// a client that implements it over the app binding's PlatformHost, which takes a procedure name and the request's bytes
// and returns the answer's. Each method is bounded by its caller's context (RFC §5.5): the app answers on a goroutine
// of its own, and a call the context ends first is abandoned, its late answer dropped.
func writeHostClient(g *protogen.GeneratedFile, s *protogen.Service) {
	ctx, msg := g.QualifiedGoIdent(goContext.Ident("Context")), g.QualifiedGoIdent(goProto.Ident("Message"))
	client := lowerCamel(s.GoName) + "Client"
	g.P()
	g.P(s.Comments.Leading, "type ", s.GoName, " interface {")
	for _, m := range s.Methods {
		g.P(m.Comments.Leading, m.GoName, "(ctx ", ctx, ", req *", m.Input.GoIdent, ") (*", m.Output.GoIdent, ", error)")
	}
	g.P("}")
	g.P()
	g.P("// The procedure names of ", s.GoName, ", as the apps' dispatchers spell them.")
	g.P("const (")
	for _, m := range s.Methods {
		g.P(formatClientProcedureConst(m), " = ", strconv.Quote(formatClientProcedure(m)))
	}
	g.P(")")
	g.P()
	g.P("// New", s.GoName, "Client is the ", s.GoName, " that call answers: the app binding's PlatformHost, which")
	g.P("// takes a procedure name and the request's bytes, and returns the answer's bytes. Each method runs call on a")
	g.P("// goroutine of its own, and returns once it answers or ctx ends, whichever is first.")
	g.P("func New", s.GoName, "Client(call func(procedure string, request []byte) ([]byte, error)) ", s.GoName, " {")
	g.P("return ", client, "(call)")
	g.P("}")
	g.P()
	g.P("type ", client, " func(procedure string, request []byte) ([]byte, error)")
	for _, m := range s.Methods {
		g.P()
		g.P("func (c ", client, ") ", m.GoName, "(ctx ", ctx, ", req *", m.Input.GoIdent, ") (*", m.Output.GoIdent,
			", error) {")
		g.P("return hostCall(ctx, c, ", formatClientProcedureConst(m), ", req, &", m.Output.GoIdent, "{})")
		g.P("}")
	}
	g.P()
	g.P("// hostAnswer is the app's answer to one host call: its bytes, or its error.")
	g.P("type hostAnswer struct {")
	g.P("answer []byte")
	g.P("err    error")
	g.P("}")
	g.P()
	g.P("// hostCall encodes req, has call answer it on a goroutine of its own, and decodes the answer into res. It returns")
	g.P("// once the answer arrives or ctx ends: a call ctx ends first is abandoned and its late answer dropped, so a host")
	g.P("// call that changes state is safe to repeat, and one whose ctx has ended already is never made. With an error it")
	g.P("// returns the zero Res, so no caller reads a half-decoded answer.")
	g.P("func hostCall[Res ", msg, "](ctx ", ctx, ", call func(string, []byte) ([]byte, error), procedure string, req ",
		msg, ", res Res) (Res, error) {")
	g.P("var zero Res")
	g.P("if ctx.Err() != nil {")
	g.P("return zero, ", goFmt.Ident("Errorf"), "(\"%s: %w\", procedure, ", goContext.Ident("Cause"), "(ctx))")
	g.P("}")
	g.P("b, err := ", goProto.Ident("Marshal"), "(req)")
	g.P("if err != nil {")
	g.P("return zero, err")
	g.P("}")
	g.P("answered := make(chan hostAnswer, 1)")
	g.P("go func() {")
	g.P("answer, err := call(procedure, b)")
	g.P("answered <- hostAnswer{answer, err}")
	g.P("}()")
	g.P("var a hostAnswer")
	g.P("select {")
	g.P("case <-ctx.Done():")
	g.P("return zero, ", goFmt.Ident("Errorf"), "(\"%s: %w\", procedure, ", goContext.Ident("Cause"), "(ctx))")
	g.P("case a = <-answered:")
	g.P("}")
	g.P("if a.err != nil {")
	g.P("return zero, a.err")
	g.P("}")
	g.P("if err := ", goProto.Ident("Unmarshal"), "(a.answer, res); err != nil {")
	g.P("return zero, ", goFmt.Ident("Errorf"), "(\"decode %T: %w\", res, err)")
	g.P("}")
	g.P("return res, nil")
	g.P("}")
}

// writeObservedResponses writes Go's side of RowChange's shape, as the app languages have it: the constraints on an
// observed query's rows and responses, and a constructor per response, through which generic code builds one.
func writeObservedResponses(g *protogen.GeneratedFile, a *api, streams []*protogen.Method) {
	if len(streams) == 0 {
		return
	}
	msg := g.QualifiedGoIdent(goProto.Ident("Message"))
	change := g.QualifiedGoIdent(streams[0].Output.Fields[2].Message.GoIdent)
	g.P()
	g.P("// ObservedRow is a row of an observed query, identified by its key for its whole life: its first field.")
	g.P("type ObservedRow interface {")
	g.P(msg)
	g.P("GetKey() string")
	g.P("}")
	g.P()
	g.P("// ObservedResponse is an observed query's response with rows R, in the shape ", change, " describes: a snapshot")
	g.P("// replaces the rows with GetRows, in order; otherwise GetChanges apply in order, and each insert or update takes")
	g.P("// its row from GetRows by index.")
	g.P("type ObservedResponse[R ObservedRow] interface {")
	g.P(msg)
	g.P("GetSnapshot() bool")
	g.P("GetRows() []R")
	g.P("GetChanges() []*", change)
	g.P("}")
	seen := map[*protogen.Message]bool{}
	for _, m := range streams {
		if seen[m.Output] {
			continue
		}
		seen[m.Output] = true
		res, row := g.QualifiedGoIdent(m.Output.GoIdent), g.QualifiedGoIdent(a.responses[m.Output.Desc.FullName()].GoIdent)
		f := m.Output.Fields
		g.P()
		g.P("// New", res, " is an update of ", m.GoName, ": a snapshot of rows, or changes whose inserts and updates")
		g.P("// take their row from rows.")
		g.P("func New", res, "(snapshot bool, rows []*", row, ", changes []*", change, ") *", res, " {")
		g.P("return &", res, "{", f[0].GoName, ": snapshot, ", f[1].GoName, ": rows, ", f[2].GoName, ": changes}")
		g.P("}")
	}
}

// writeInterfaces writes Services, an interface per service and the procedure names, and returns the unary and
// streaming methods.
func writeInterfaces(g *protogen.GeneratedFile, services []*protogen.Service) (unary, streams []*protogen.Method) {
	ctx := g.QualifiedGoIdent(goContext.Ident("Context"))
	g.P("// Services is every service of this package, a field each, which Call and Subscribe dispatch to.",
		" The core sets each")
	g.P("// field to its service's package, or to the service's Unimplemented stub until that package exists.")
	g.P("type Services struct {")
	for _, s := range services {
		g.P(formatServiceField(s), " ", s.GoName)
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
			g.P(formatClientProcedureConst(m), " = ", strconv.Quote(formatClientProcedure(m)))
		}
	}
	g.P(")")
	return unary, streams
}

// formatServiceField returns the field of Services that holds s: its name less "Service".
func formatServiceField(s *protogen.Service) string { return strings.TrimSuffix(s.GoName, "Service") }

// writeUnimplemented writes each service's Unimplemented stub, which its package embeds so that a method it does not
// define fails with its procedure's name and errors.ErrUnsupported.
func writeUnimplemented(g *protogen.GeneratedFile, services []*protogen.Service) {
	ctx := g.QualifiedGoIdent(goContext.Ident("Context"))
	unsupported := g.QualifiedGoIdent(goErrors.Ident("ErrUnsupported"))
	errorf := g.QualifiedGoIdent(goFmt.Ident("Errorf"))
	for _, s := range services {
		stub := "Unimplemented" + s.GoName
		g.P()
		g.P("// ", stub, " implements ", s.GoName, " with methods that fail with their procedure's name and")
		g.P("// errors.ErrUnsupported. The service's package embeds it, so each method it does not define fails.")
		g.P("type ", stub, " struct{}")
		for _, m := range s.Methods {
			err := errorf + "(\"%s: %w\", " + formatClientProcedureConst(m) + ", " + unsupported + ")"
			g.P()
			if m.Desc.IsStreamingServer() {
				g.P("func (", stub, ") ", m.GoName, "(", ctx, ", *", m.Input.GoIdent, ", func(*", m.Output.GoIdent,
					") error) error {")
				g.P("return ", err)
			} else {
				g.P("func (", stub, ") ", m.GoName, "(", ctx, ", *", m.Input.GoIdent, ") (*", m.Output.GoIdent,
					", error) {")
				g.P("return nil, ", err)
			}
			g.P("}")
		}
	}
}

// writeEntrypoints writes Call and Subscribe, which find a method by its procedure name.
func writeEntrypoints(g *protogen.GeneratedFile, unary, streams []*protogen.Method) {
	ctx := g.QualifiedGoIdent(goContext.Ident("Context"))
	g.P()
	g.P("// ErrUnknownProcedure is the error for a procedure name that no method of the right kind has.")
	g.P("var ErrUnknownProcedure = ", goErrors.Ident("New"), "(\"unknown procedure\")")
	g.P()
	g.P("// Call runs a unary method of services: it decodes request, calls the method and encodes its answer.")
	g.P("func Call(ctx ", ctx, ", services *Services, procedure string, request []byte) ([]byte, error) {")
	g.P("switch procedure {")
	for _, m := range unary {
		g.P("case ", formatClientProcedureConst(m), ":")
		g.P("return unary(ctx, request, &", m.Input.GoIdent, "{}, services.", formatServiceField(m.Parent), ".",
			m.GoName, ")")
	}
	g.P("}")
	g.P("return nil, ", goFmt.Ident("Errorf"), "(\"%w %s\", ErrUnknownProcedure, procedure)")
	g.P("}")
	g.P()
	g.P("// Subscribe runs a streaming method of services, passing each encoded update to send, and returns",
		" when the method")
	g.P("// does.")
	g.P("func Subscribe(ctx ", ctx, ", services *Services, procedure string, request []byte,",
		" send func([]byte) error) error {")
	g.P("switch procedure {")
	for _, m := range streams {
		g.P("case ", formatClientProcedureConst(m), ":")
		g.P("return stream(ctx, request, &", m.Input.GoIdent, "{}, services.", formatServiceField(m.Parent), ".",
			m.GoName, ", send)")
	}
	g.P("}")
	g.P("return ", goFmt.Ident("Errorf"), "(\"%w %s\", ErrUnknownProcedure, procedure)")
	g.P("}")
}

// writeCodecs writes the generic helpers Call and Subscribe use; stream only when a method streams.
func writeCodecs(g *protogen.GeneratedFile, streaming bool) {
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
