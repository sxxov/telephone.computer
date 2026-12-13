package main

import (
	"errors"
	"fmt"
	"path"
	"slices"

	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	"telephone.computer/tools/internal/privacy"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/served"
)

var (
	goHTTP = protogen.GoImportPath("net/http")
)

// errShape fails a request field whose shape the server API refuses: content or a secret that holds no text, or a
// message from another package but a Timestamp. check:sensitivity owns these rules, for requests and responses alike,
// and says why (tools/cmd/sensitivity's Shapes); go-server only has no type to give such a field.
var errShape = errors.New("a shape check:sensitivity refuses, so the server package has no type for it")

// writeGoserver writes the server's side of each server API, in a package beside its Connect code: per service, the
// interface its handlers implement, whose requests are plain structs with content and secrets in shared/sensitive
// types, as are the replies of the methods whose response holds content (isReply), and the Connect handler that
// converts each request before a handler sees it and each reply after the handler returns, with codecs whose errors
// quote nothing (writeServerCodecs) and each call's read limit from its schema's bounds (writeServerLimits). A method
// with no side effects may take no field that may not print (isUnfitForURL). prefix is the output directory's import
// path.
func writeGoserver(gen *protogen.Plugin, files []*protogen.File, prefix string) error {
	if prefix == "" {
		return errors.New("go-server needs go_package_prefix, the import path of its output directory")
	}
	s := &goserver{
		structs: map[*protogen.Message]bool{}, froms: map[*protogen.Message]bool{}, tos: map[*protogen.Message]bool{},
		received: map[*protogen.Message]bool{}, returned: map[*protogen.Message]bool{},
	}
	for _, f := range files {
		for _, svc := range f.Services {
			for _, m := range svc.Methods {
				s.markHeld(m.Input, s.received)
				if isReply(m) {
					s.markHeld(m.Output, s.returned)
				}
			}
		}
	}
	packages := map[string]*goserverPackage{}
	var order []*goserverPackage
	for _, f := range files {
		if len(f.Services) == 0 {
			continue
		}
		dir := path.Dir(f.Desc.Path()) + "/" + string(f.GoPackageName) + scope.ServerSuffix
		pkg := protogen.GoImportPath(prefix + "/" + dir)
		if packages[dir] == nil {
			packages[dir] = &goserverPackage{dir: dir, path: pkg, name: string(f.GoPackageName) + scope.ServerSuffix}
			order = append(order, packages[dir])
			writeServerCodecs(gen.NewGeneratedFile(dir+"/codecs.codegen.go", pkg), packages[dir].name)
		}
		s.g = gen.NewGeneratedFile(dir+"/"+path.Base(f.GeneratedFilenamePrefix)+scope.ServerFileSuffix, pkg)
		s.pkg = packages[dir]
		s.connect = protogen.GoImportPath(string(f.GoImportPath) + "/" + string(f.GoPackageName) + scope.ConnectSuffix)
		if err := s.generateServerFile(f); err != nil {
			return err
		}
	}
	for _, p := range order {
		writeServerLimits(gen.NewGeneratedFile(p.dir+"/limits.codegen.go", p.path), p)
	}
	return nil
}

type goserver struct {
	g       *protogen.GeneratedFile
	pkg     *goserverPackage
	connect protogen.GoImportPath
	// What is written so far, for the whole package: a message's struct, its converter from the proto message, which a
	// request needs, and its converter to the proto message, which a reply needs.
	structs, froms, tos map[*protogen.Message]bool
	// The messages a request holds, and those a reply holds, at any depth (markHeld): one struct serves both.
	received, returned map[*protogen.Message]bool
}

// goserverPackage is one server package, and the calls of every service it serves, in the schema's order.
type goserverPackage struct {
	dir, name string
	path      protogen.GoImportPath
	calls     []goserverCall
}

// goserverCall is one method: its name, its procedure's constant in the Connect package, and its read limit
// (readLimit), or why its request has none.
type goserverCall struct {
	method    protoreflect.FullName
	procedure protogen.GoIdent
	limit     int
	unbounded error
}

func (s *goserver) generateServerFile(f *protogen.File) error {
	g := s.g
	g.P(formatHeader("//"))
	g.P("// Source: ", f.Desc.Path())
	g.P()
	g.P("package ", f.GoPackageName, scope.ServerSuffix)
	var requests, replies []*protogen.Message
	for _, svc := range f.Services {
		name := svc.GoName
		if n := len(name) - len("Service"); n > 0 && name[n:] == "Service" {
			name = name[:n]
		}
		g.P()
		g.P("// ", name, "Server is ", svc.Desc.FullName(), " as its handlers see it. Each request arrives as a plain struct whose")
		g.P("// content is sensitive.Text or sensitive.Media, and whose secrets are sensitive.Secret, never as the proto")
		g.P("// message. Headers travel in the context (connect.CallInfoForHandlerContext).")
		if slices.ContainsFunc(svc.Methods, isReply) {
			g.P("// A method whose response holds content returns a plain struct too, whose content is sensitive.Text: the")
			g.P("// Connect handler converts it into the response once the method has returned.")
		}
		g.P("type ", name, "Server interface {")
		for _, m := range svc.Methods {
			if m.Desc.IsStreamingClient() || m.Desc.IsStreamingServer() {
				return fmt.Errorf("%s: streaming is not supported in a server API yet", m.Desc.FullName())
			}
			// Connect serves a method with no side effects over GET too, with the request in the URL.
			level := m.Desc.Options().(*descriptorpb.MethodOptions).GetIdempotencyLevel()
			if level == descriptorpb.MethodOptions_NO_SIDE_EFFECTS && isUnfitForURL(m.Input) {
				return fmt.Errorf("%s: its request holds content, a secret or an identifier, so it may not be "+
					"NO_SIDE_EFFECTS: Connect would serve it over GET, with the request in the URL, which proxy and "+
					"access logs record; declare it IDEMPOTENT", m.Desc.FullName())
			}
			returns := []any{"*", m.Output.GoIdent}
			if isReply(m) {
				returns = []any{m.Output.GoIdent.GoName}
				replies = append(replies, m.Output)
			}
			g.P(append(append([]any{m.Comments.Leading, m.GoName, "(ctx ", goContext.Ident("Context"), ", req ",
				m.Input.GoIdent.GoName, ") ("}, returns...), ", error)")...)
			requests = append(requests, m.Input)
			limit, err := readLimit(m.Input.Desc)
			s.pkg.calls = append(s.pkg.calls,
				goserverCall{m.Desc.FullName(), s.connect.Ident(formatClientProcedureConst(m)), limit, err})
		}
		g.P("}")
		g.P()
		impl, constructor := formatLowerCamel(svc.GoName), served.FormatHandlerConstructor(svc.GoName)
		g.P("// ", constructor, " serves srv over Connect, at the path it returns. Its codecs fail a request that")
		g.P("// does not decode without quoting it, and each call whose request the schema bounds reads no more of one than")
		g.P("// ReadBytesMax: no option replaces either.")
		g.P("func ", constructor, "(srv ", name, "Server, opts ...", goConnect.Ident("HandlerOption"), ") (string, ",
			goHTTP.Ident("Handler"), ") {")
		g.P("return ", s.connect.Ident(constructor), "(", impl, "{srv}, withFixed(opts)...)")
		g.P("}")
		g.P()
		g.P("type ", impl, " struct{ srv ", name, "Server }")
		for _, m := range svc.Methods {
			g.P()
			g.P("func (s ", impl, ") ", m.GoName, "(ctx ", goContext.Ident("Context"), ", req *", m.Input.GoIdent, ") (*",
				m.Output.GoIdent, ", error) {")
			if !isReply(m) {
				g.P("return s.srv.", m.GoName, "(ctx, from", m.Input.GoIdent.GoName, "(req))")
				g.P("}")
				continue
			}
			g.P("r, err := s.srv.", m.GoName, "(ctx, from", m.Input.GoIdent.GoName, "(req))")
			g.P("if err != nil {")
			g.P("return nil, err")
			g.P("}")
			g.P("return to", m.Output.GoIdent.GoName, "(r), nil")
			g.P("}")
		}
	}
	for _, m := range requests {
		if err := s.generateRequest(m); err != nil {
			return err
		}
	}
	for _, m := range replies {
		if err := s.generateReply(m); err != nil {
			return err
		}
	}
	return nil
}

// generateStruct writes a message's struct, once for the package, which a request and a reply that hold it share.
// side, "request" or "reply", names what needs it in an error.
func (s *goserver) generateStruct(m *protogen.Message, side string) error {
	if s.structs[m] {
		return nil
	}
	s.structs[m] = true
	// An optional field's oneof is protobuf's, which the optional rule below refuses for what it is.
	if hasOneof(m) {
		return fmt.Errorf("%s: a oneof is not supported in a server %s yet", m.Desc.FullName(), side)
	}
	var fields []any
	for _, f := range m.Fields {
		t, _, err := s.generateField(f, side)
		if err != nil {
			return fmt.Errorf("%s: %w", f.Desc.FullName(), err)
		}
		fields = append(append(append(fields, f.Comments.Leading, f.GoName, " "), t...), "\n")
	}
	how := "receives"
	switch {
	case s.received[m] && s.returned[m]:
		how = "receives and returns"
	case s.returned[m]:
		how = "returns"
	}
	g, name := s.g, m.GoIdent.GoName
	g.P()
	g.P("// ", name, " is ", m.Desc.FullName(), " as a handler ", how, " it.")
	if len(fields) == 0 {
		g.P("type ", name, " struct{}")
	} else {
		g.P(append(append([]any{"type ", name, " struct {\n"}, fields...), "}")...)
	}
	return nil
}

// generateRequest writes a request message's struct and its converter from the proto message, then those of the
// messages it holds.
func (s *goserver) generateRequest(m *protogen.Message) error {
	if s.froms[m] {
		return nil
	}
	s.froms[m] = true
	if err := s.generateStruct(m, "request"); err != nil {
		return err
	}
	g, name := s.g, m.GoIdent.GoName
	var sets, loops []any
	for _, f := range m.Fields {
		_, value, _ := s.generateField(f, "request") // generateStruct has refused every field that fails
		if f.Desc.IsList() {
			loop := []any{"for _, v := range m.Get", f.GoName, "() {\nr.", f.GoName, " = append(r.", f.GoName, ", "}
			loops = append(append(append(loops, loop...), value...), ")\n}\n")
		} else {
			sets = append(append(append(sets, f.GoName, ": "), value...), ",\n")
		}
	}
	g.P()
	g.P("func from", name, "(m *", m.GoIdent, ") ", name, " {")
	if len(loops) == 0 {
		g.P(append(append([]any{"return ", name, "{\n"}, sets...), "}")...)
	} else {
		g.P(append(append([]any{"r := ", name, "{\n"}, sets...), "}")...)
		loops[len(loops)-1] = ")\n}" // the last loop's close, whose newline P writes
		g.P(loops...)
		g.P("return r")
	}
	g.P("}")
	for _, n := range s.listHeld(m) {
		if err := s.generateRequest(n); err != nil {
			return err
		}
	}
	return nil
}

// listHeld returns the messages m's fields hold, in field order, each a struct of its own: every one but a Timestamp,
// which is a time.Time.
func (s *goserver) listHeld(m *protogen.Message) []*protogen.Message {
	var held []*protogen.Message
	for _, f := range m.Fields {
		if f.Message != nil && !s.isTimestamp(f) {
			held = append(held, f.Message)
		}
	}
	return held
}

// markHeld marks m, and every message it holds at any depth, in marked.
func (s *goserver) markHeld(m *protogen.Message, marked map[*protogen.Message]bool) {
	if marked[m] {
		return
	}
	marked[m] = true
	for _, n := range s.listHeld(m) {
		s.markHeld(n, marked)
	}
}

func (s *goserver) isTimestamp(f *protogen.Field) bool {
	return f.Message != nil && f.Message.Desc.FullName() == privacy.Timestamp
}

// generateField returns a field's Go type, the same in a request's struct and a reply's, and the expression that
// converts one value of a request's, v for a list's element. side, "request" or "reply", names what needs it in an
// error.
func (s *goserver) generateField(f *protogen.Field, side string) (t []any, value []any, err error) {
	get := []any{"m.Get", f.GoName, "()"}
	if f.Desc.IsList() {
		get = []any{"v"}
	}
	list := func(t ...any) []any {
		if f.Desc.IsList() {
			return append([]any{"[]"}, t...)
		}
		return t
	}
	kind, content, secret := f.Desc.Kind(), privacy.IsContent(f.Desc), privacy.IsSecret(f.Desc)
	switch {
	case f.Desc.IsMap() || f.Desc.HasOptionalKeyword():
		return nil, nil, fmt.Errorf("maps and optional are not supported in a server %s yet", side)
	case content && kind == protoreflect.StringKind:
		return list(goSensitive.Ident("Text")), append([]any{goSensitive.Ident("NewText"), "("}, append(get, ")")...), nil
	case content && kind == protoreflect.BytesKind:
		// The converted message is dropped, so its bytes are handed over, as NewMedia requires.
		return list(goSensitive.Ident("Media")), append([]any{goSensitive.Ident("NewMedia"), "("}, append(get, ")")...), nil
	case secret && kind == protoreflect.StringKind:
		return list(goSensitive.Ident("Secret")), append([]any{goSensitive.Ident("NewSecret"), "("}, append(get, ")")...), nil
	case secret && kind == protoreflect.BytesKind:
		return nil, nil, fmt.Errorf("a secret in bytes is not supported in a server %s yet: sensitive.Secret holds "+
			"a string", side)
	case content || secret:
		return nil, nil, errShape
	case kind == protoreflect.BytesKind:
		return list("[]byte"), get, nil
	case s.isTimestamp(f):
		return list(goTime.Ident("Time")), append(get, ".AsTime()"), nil
	case f.Message != nil && f.Message.GoIdent.GoImportPath != f.Parent.GoIdent.GoImportPath:
		return nil, nil, errShape
	case f.Message != nil:
		return list(f.Message.GoIdent.GoName), append([]any{"from", f.Message.GoIdent.GoName, "("}, append(get, ")")...), nil
	case f.Enum != nil:
		return list(f.Enum.GoIdent), get, nil
	}
	if t, ok := goScalars[kind]; ok {
		return list(t), get, nil
	}
	return nil, nil, fmt.Errorf("%s is not supported in a server %s", kind, side)
}

// isUnfitForURL reports whether a request may not travel in a URL, which proxy and access logs record: it holds a field
// that is not privacy.IsPrintable, one that declares any level but NONE or holds text and declares nothing, in its own
// fields or in any message it holds. Only the allowlisted logger may write an identifier.
func isUnfitForURL(m *protogen.Message) bool {
	return privacy.Find(m.Desc, func(fd protoreflect.FieldDescriptor) bool { return !privacy.IsPrintable(fd) }) != nil
}

var goScalars = map[protoreflect.Kind]string{
	protoreflect.StringKind: "string", protoreflect.BoolKind: "bool", protoreflect.Int32Kind: "int32",
	protoreflect.Int64Kind: "int64", protoreflect.Uint32Kind: "uint32", protoreflect.Uint64Kind: "uint64",
	protoreflect.FloatKind: "float32", protoreflect.DoubleKind: "float64",
}

// writeServerCodecs writes, once per server package, the codecs its handlers install in place of Connect's own: they
// decode alike, binary and JSON, but a request that does not decode fails with one fixed error. Connect's own codecs
// quote the request in theirs, which reaches the response and any log of it, and a request may hold content.
func writeServerCodecs(g *protogen.GeneratedFile, pkg string) {
	// Each method starts by asserting m is a proto message, as Connect's generated code always passes.
	message := []any{"msg, ok := m.(", goProto.Ident("Message"), ")\nif !ok {\nreturn "}
	notProto := []any{goFmt.Ident("Errorf"), "(\"%T is not a proto message\", m)\n}"}
	g.P(formatHeader("//"))
	g.P()
	g.P("package ", pkg)
	g.P()
	g.P("// errUndecodable is the error of every request that does not decode, whatever it holds.")
	g.P("var errUndecodable = ", goErrors.Ident("New"), "(\"the request does not decode\")")
	g.P()
	g.P("// codecs replace Connect's own codecs, by name: binary, and JSON with and without a charset.")
	g.P("var codecs = []", goConnect.Ident("HandlerOption"), "{")
	g.P(goConnect.Ident("WithCodec"), "(protoCodec{}),")
	g.P(goConnect.Ident("WithCodec"), "(jsonCodec{\"json\"}),")
	g.P(goConnect.Ident("WithCodec"), "(jsonCodec{\"json; charset=utf-8\"}),")
	g.P("}")
	g.P()
	g.P("// withFixed is opts, then the codecs and the read limits, so no option replaces them.")
	g.P("func withFixed(opts []", goConnect.Ident("HandlerOption"), ") []", goConnect.Ident("HandlerOption"), " {")
	g.P("return append(append(", goSlices.Ident("Clip"), "(opts), codecs...), readLimits)")
	g.P("}")
	g.P()
	g.P("type protoCodec struct{}")
	g.P()
	g.P("func (protoCodec) Name() string { return \"proto\" }")
	g.P()
	g.P("func (protoCodec) Marshal(m any) ([]byte, error) {")
	g.P(append(append(append([]any{}, message...), "nil, "), notProto...)...)
	g.P("return ", goProto.Ident("Marshal"), "(msg)")
	g.P("}")
	g.P()
	g.P("func (protoCodec) Unmarshal(b []byte, m any) error {")
	g.P(append(append([]any{}, message...), notProto...)...)
	g.P("if ", goProto.Ident("Unmarshal"), "(b, msg) != nil {")
	g.P("return errUndecodable")
	g.P("}")
	g.P("return nil")
	g.P("}")
	g.P()
	g.P("type jsonCodec struct{ name string }")
	g.P()
	g.P("func (c jsonCodec) Name() string { return c.name }")
	g.P()
	g.P("func (jsonCodec) Marshal(m any) ([]byte, error) {")
	g.P(append(append(append([]any{}, message...), "nil, "), notProto...)...)
	g.P("return ", goProtoJSON.Ident("Marshal"), "(msg)")
	g.P("}")
	g.P()
	g.P("// Unmarshal drops unknown fields, as Connect's own JSON codec does, so a client on a newer schema still works.")
	g.P("func (jsonCodec) Unmarshal(b []byte, m any) error {")
	g.P(append(append([]any{}, message...), notProto...)...)
	g.P("if len(b) == 0 || (", goProtoJSON.Ident("UnmarshalOptions"), "{DiscardUnknown: true}).Unmarshal(b, msg) != nil {")
	g.P("return errUndecodable")
	g.P("}")
	g.P("return nil")
	g.P("}")
}
