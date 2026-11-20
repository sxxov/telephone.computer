package main

import (
	"errors"
	"fmt"
	"path"

	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	"telephone.computer/tools/internal/privacy"
	"telephone.computer/tools/internal/scope"
)

var (
	goHTTP      = protogen.GoImportPath("net/http")
	goTime      = protogen.GoImportPath("time")
	goSlices    = protogen.GoImportPath("slices")
	goIter      = protogen.GoImportPath("iter")
	goMaps      = protogen.GoImportPath("maps")
	goConnect   = protogen.GoImportPath(scope.Connect)
	goProtoJSON = protogen.GoImportPath("google.golang.org/protobuf/encoding/protojson")
	goSensitive = protogen.GoImportPath(scope.Sensitive)
)

// errShape fails a request field whose shape the server API refuses: content or a secret that holds no text, or a
// message from another package but a Timestamp. check:sensitivity owns these rules, for requests and responses alike,
// and says why (tools/sensitivity's Shapes); go-server only has no type to give such a field.
var errShape = errors.New("a shape check:sensitivity refuses, so the server package has no type for it")

// goServer writes the server's side of each server API, in a package beside its Connect code: per service, the
// interface its handlers implement, whose requests are plain structs with content and secrets in shared/sensitive
// types, and the Connect handler that converts each request before a handler sees it, with codecs whose errors quote
// nothing (serverCodecs) and each call's read limit from its schema's bounds (serverLimits). A method with no side
// effects may take no field that may not print (unfitForURL). prefix is the output directory's import path.
func goServer(gen *protogen.Plugin, files []*protogen.File, prefix string) error {
	if prefix == "" {
		return errors.New("go-server needs go_package_prefix, the import path of its output directory")
	}
	s := &server{seen: map[*protogen.Message]bool{}}
	packages := map[string]*serverPackage{}
	var order []*serverPackage
	for _, f := range files {
		if len(f.Services) == 0 {
			continue
		}
		dir := path.Dir(f.Desc.Path()) + "/" + string(f.GoPackageName) + scope.ServerSuffix
		pkg := protogen.GoImportPath(prefix + "/" + dir)
		if packages[dir] == nil {
			packages[dir] = &serverPackage{dir: dir, path: pkg, name: string(f.GoPackageName) + scope.ServerSuffix}
			order = append(order, packages[dir])
			serverCodecs(gen.NewGeneratedFile(dir+"/codecs.codegen.go", pkg), packages[dir].name)
		}
		s.g = gen.NewGeneratedFile(dir+"/"+path.Base(f.GeneratedFilenamePrefix)+".server.go", pkg)
		s.pkg = packages[dir]
		s.connect = protogen.GoImportPath(string(f.GoImportPath) + "/" + string(f.GoPackageName) + scope.ConnectSuffix)
		if err := s.file(f); err != nil {
			return err
		}
	}
	for _, p := range order {
		serverLimits(gen.NewGeneratedFile(p.dir+"/limits.codegen.go", p.path), p)
	}
	return nil
}

type server struct {
	g       *protogen.GeneratedFile
	pkg     *serverPackage
	connect protogen.GoImportPath
	seen    map[*protogen.Message]bool // the request structs written so far, for the whole package
}

// serverPackage is one server package, and the calls of every service it serves, in the schema's order.
type serverPackage struct {
	dir, name string
	path      protogen.GoImportPath
	calls     []call
}

// call is one method: its name, its procedure's constant in the Connect package, and its read limit (readLimit), or
// why its request has none.
type call struct {
	method    protoreflect.FullName
	procedure protogen.GoIdent
	limit     int
	unbounded error
}

func (s *server) file(f *protogen.File) error {
	g := s.g
	g.P(header("//"))
	g.P("// Source: ", f.Desc.Path())
	g.P()
	g.P("package ", f.GoPackageName, scope.ServerSuffix)
	var requests []*protogen.Message
	for _, svc := range f.Services {
		name := svc.GoName
		if n := len(name) - len("Service"); n > 0 && name[n:] == "Service" {
			name = name[:n]
		}
		g.P()
		g.P("// ", name, "Server is ", svc.Desc.FullName(), " as its handlers see it. Each request arrives as a plain struct whose")
		g.P("// content is sensitive.Text or sensitive.Media, and whose secrets are sensitive.Secret, never as the proto")
		g.P("// message. Headers travel in the context (connect.CallInfoForHandlerContext).")
		g.P("type ", name, "Server interface {")
		for _, m := range svc.Methods {
			if m.Desc.IsStreamingClient() || m.Desc.IsStreamingServer() {
				return fmt.Errorf("%s: streaming is not supported in a server API yet", m.Desc.FullName())
			}
			// Connect serves a method with no side effects over GET too, with the request in the URL.
			level := m.Desc.Options().(*descriptorpb.MethodOptions).GetIdempotencyLevel()
			if level == descriptorpb.MethodOptions_NO_SIDE_EFFECTS && unfitForURL(m.Input) {
				return fmt.Errorf("%s: its request holds content, a secret or an identifier, so it may not be "+
					"NO_SIDE_EFFECTS: Connect would serve it over GET, with the request in the URL, which proxy and "+
					"access logs record; declare it IDEMPOTENT", m.Desc.FullName())
			}
			g.P(m.Comments.Leading, m.GoName, "(ctx ", goContext.Ident("Context"), ", req ", m.Input.GoIdent.GoName, ") (*",
				m.Output.GoIdent, ", error)")
			requests = append(requests, m.Input)
			limit, err := readLimit(m.Input.Desc)
			s.pkg.calls = append(s.pkg.calls,
				call{m.Desc.FullName(), s.connect.Ident(procedureConst(m)), limit, err})
		}
		g.P("}")
		g.P()
		impl := lowerCamel(svc.GoName)
		g.P("// New", svc.GoName, "Handler serves srv over Connect, at the path it returns. Its codecs fail a request that")
		g.P("// does not decode without quoting it, and each call whose request the schema bounds reads no more of one than")
		g.P("// ReadBytesMax: no option replaces either.")
		g.P("func New", svc.GoName, "Handler(srv ", name, "Server, opts ...", goConnect.Ident("HandlerOption"), ") (string, ",
			goHTTP.Ident("Handler"), ") {")
		g.P("return ", s.connect.Ident("New"+svc.GoName+"Handler"), "(", impl, "{srv}, withFixed(opts)...)")
		g.P("}")
		g.P()
		g.P("type ", impl, " struct{ srv ", name, "Server }")
		for _, m := range svc.Methods {
			g.P()
			g.P("func (s ", impl, ") ", m.GoName, "(ctx ", goContext.Ident("Context"), ", req *", m.Input.GoIdent, ") (*",
				m.Output.GoIdent, ", error) {")
			g.P("return s.srv.", m.GoName, "(ctx, from", m.Input.GoIdent.GoName, "(req))")
			g.P("}")
		}
	}
	for _, m := range requests {
		if err := s.request(m); err != nil {
			return err
		}
	}
	return nil
}

// request writes a request message's struct and its converter, then those of the messages it holds.
func (s *server) request(m *protogen.Message) error {
	if s.seen[m] {
		return nil
	}
	s.seen[m] = true
	g, name := s.g, m.GoIdent.GoName
	// An optional field's oneof is protobuf's, which the optional rule below refuses for what it is.
	if hasOneof(m) {
		return fmt.Errorf("%s: a oneof is not supported in a server request yet", m.Desc.FullName())
	}
	var fields, sets, loops []any
	var nested []*protogen.Message
	for _, f := range m.Fields {
		t, value, err := s.field(f)
		if err != nil {
			return fmt.Errorf("%s: %w", f.Desc.FullName(), err)
		}
		fields = append(append(append(fields, f.Comments.Leading, f.GoName, " "), t...), "\n")
		if f.Desc.IsList() {
			loop := []any{"for _, v := range m.Get", f.GoName, "() {\nr.", f.GoName, " = append(r.", f.GoName, ", "}
			loops = append(append(append(loops, loop...), value...), ")\n}\n")
		} else {
			sets = append(append(append(sets, f.GoName, ": "), value...), ",\n")
		}
		if f.Message != nil && f.Message.Desc.FullName() != privacy.Timestamp {
			nested = append(nested, f.Message)
		}
	}
	g.P()
	g.P("// ", name, " is ", m.Desc.FullName(), " as a handler receives it.")
	if len(fields) == 0 {
		g.P("type ", name, " struct{}")
	} else {
		g.P(append(append([]any{"type ", name, " struct {\n"}, fields...), "}")...)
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
	for _, n := range nested {
		if err := s.request(n); err != nil {
			return err
		}
	}
	return nil
}

// field returns a request field's Go type and the expression that converts one value, v for a list's element.
func (s *server) field(f *protogen.Field) (t []any, value []any, err error) {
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
	kind, content, secret := f.Desc.Kind(), privacy.Content(f.Desc), privacy.Secret(f.Desc)
	switch {
	case f.Desc.IsMap() || f.Desc.HasOptionalKeyword():
		return nil, nil, errors.New("maps and optional are not supported in a server request yet")
	case content && kind == protoreflect.StringKind:
		return list(goSensitive.Ident("Text")), append([]any{goSensitive.Ident("NewText"), "("}, append(get, ")")...), nil
	case content && kind == protoreflect.BytesKind:
		// The converted message is dropped, so its bytes are handed over, as NewMedia requires.
		return list(goSensitive.Ident("Media")), append([]any{goSensitive.Ident("NewMedia"), "("}, append(get, ")")...), nil
	case secret && kind == protoreflect.StringKind:
		return list(goSensitive.Ident("Secret")), append([]any{goSensitive.Ident("NewSecret"), "("}, append(get, ")")...), nil
	case secret && kind == protoreflect.BytesKind:
		return nil, nil, errors.New("a secret in bytes is not supported in a server request yet: sensitive.Secret holds " +
			"a string")
	case content || secret:
		return nil, nil, errShape
	case kind == protoreflect.BytesKind:
		return list("[]byte"), get, nil
	case f.Message != nil && f.Message.Desc.FullName() == privacy.Timestamp:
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
	return nil, nil, fmt.Errorf("%s is not supported in a server request", kind)
}

// unfitForURL says whether a request may not travel in a URL, which proxy and access logs record: it holds a field
// that is not privacy.Printable, one that declares any level but NONE or holds text and declares nothing, in its own
// fields or in any message it holds. Only the allowlisted logger may write an identifier.
func unfitForURL(m *protogen.Message) bool {
	return privacy.Find(m.Desc, func(fd protoreflect.FieldDescriptor) bool { return !privacy.Printable(fd) }) != nil
}

var goScalars = map[protoreflect.Kind]string{
	protoreflect.StringKind: "string", protoreflect.BoolKind: "bool", protoreflect.Int32Kind: "int32",
	protoreflect.Int64Kind: "int64", protoreflect.Uint32Kind: "uint32", protoreflect.Uint64Kind: "uint64",
	protoreflect.FloatKind: "float32", protoreflect.DoubleKind: "float64",
}

// serverCodecs writes, once per server package, the codecs its handlers install in place of Connect's own: they decode
// alike, binary and JSON, but a request that does not decode fails with one fixed error. Connect's own codecs quote the
// request in theirs, which reaches the response and any log of it, and a request may hold content.
func serverCodecs(g *protogen.GeneratedFile, pkg string) {
	// Each method starts by asserting m is a proto message, as Connect's generated code always passes.
	message := []any{"msg, ok := m.(", goProto.Ident("Message"), ")\nif !ok {\nreturn "}
	notProto := []any{goFmt.Ident("Errorf"), "(\"%T is not a proto message\", m)\n}"}
	g.P(header("//"))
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
