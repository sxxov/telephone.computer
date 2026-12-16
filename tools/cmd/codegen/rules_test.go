package main

import (
	"fmt"
	"strings"
	"testing"

	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/known/timestamppb"
	"google.golang.org/protobuf/types/pluginpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/shared/sensitive"
	routesv1 "telephone.computer/tools/cmd/codegen/gen/routes/v1"
	"telephone.computer/tools/internal/fixture"
)

// newPlugin builds the request buf would send for one file of package t.v1, given in text format after its package.
func newPlugin(t *testing.T, body string) *protogen.Plugin {
	t.Helper()
	return buildPlugin(t, fixture.BuildProto(t, "t.v1", body, nil))
}

// buildPlugin builds the request buf would send for f, a file fixture.BuildProto built, which may import
// google/protobuf/timestamp.proto.
func buildPlugin(t *testing.T, f *descriptorpb.FileDescriptorProto) *protogen.Plugin {
	t.Helper()
	// The request crosses the wire, as from buf, so the options decode as they do there: through the extensions the
	// plugin links.
	b, err := proto.Marshal(&pluginpb.CodeGeneratorRequest{
		FileToGenerate: []string{f.GetName()},
		ProtoFile: []*descriptorpb.FileDescriptorProto{
			protodesc.ToFileDescriptorProto(descriptorpb.File_google_protobuf_descriptor_proto),
			protodesc.ToFileDescriptorProto(timestamppb.File_google_protobuf_timestamp_proto), f,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	var req pluginpb.CodeGeneratorRequest
	if err := proto.Unmarshal(b, &req); err != nil {
		t.Fatal(err)
	}
	gen, err := protogen.Options{}.New(&req)
	if err != nil {
		t.Fatal(err)
	}
	return gen
}

func formatField(name string, number int, kind string) string {
	return `field { name: "` + name + `" json_name: "` + name + `" number: ` + string(rune('0'+number)) +
		` label: LABEL_OPTIONAL type: ` + kind + ` }`
}

const (
	row    = `message_type { name: "Row" field { name: "key" number: 1 label: LABEL_OPTIONAL type: TYPE_STRING } }`
	change = `message_type { name: "RowChange" }`
)

func formatObserved(fields string) string {
	return row + ` message_type { name: "Req" } message_type { name: "Res" ` + fields + ` }` +
		` service { name: "S" method { name: "Watch" input_type: ".t.v1.Req" output_type: ".t.v1.Res" server_streaming: true } }`
}

// Go's side of an observed method's response: the constraints on rows and responses, and a constructor, through which
// the core's generic diff engine builds the method's updates.
func TestGoBuildsEachObservedResponse(t *testing.T) {
	t.Parallel()
	const message = `field { name: "%s" json_name: "%[1]s" number: %d label: %s type: %s %s }`
	res := fmt.Sprintf(message, "snapshot", 1, "LABEL_OPTIONAL", "TYPE_BOOL", "") +
		fmt.Sprintf(message, "rows", 2, "LABEL_REPEATED", "TYPE_MESSAGE", `type_name: ".core.v1.Row"`) +
		fmt.Sprintf(message, "changes", 3, "LABEL_REPEATED", "TYPE_MESSAGE", `type_name: ".core.v1.RowChange"`)
	gen := buildPlugin(t, fixture.BuildProto(t, "core.v1", row+` `+change+` message_type { name: "Req" } message_type { name: "Res" `+
		res+` } service { name: "S" method { name: "Watch" input_type: ".core.v1.Req" output_type: ".core.v1.Res"`+
		` server_streaming: true } }`, nil))
	if err := generateGolang(gen, listGenerated(gen)); err != nil {
		t.Fatal(err)
	}
	out := gen.Response().GetFile()[0].GetContent()
	for _, want := range []string{
		"type ObservedRow interface {",
		"type ObservedResponse[R ObservedRow] interface {",
		"GetChanges() []*RowChange",
		"func NewRes(snapshot bool, rows []*Row, changes []*RowChange) *Res {",
		"return &Res{Snapshot: snapshot, Rows: rows, Changes: changes}",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("lacks %q:\n%s", want, out)
		}
	}
}

// The platform host's service runs the other way round: the app answers it and the core calls it. So it stays out of
// the core's Services, the Unimplemented stubs, Call and CoreAPI, and becomes the core's client and the apps' protocol,
// dispatcher and fake.
func TestThePlatformHostIsTheAppsToAnswerAndTheCoresToCall(t *testing.T) {
	t.Parallel()
	gen := buildPlugin(t, fixture.BuildProto(t, "core.v1", `message_type { name: "M" `+formatField("a", 1, "TYPE_STRING")+` }`+
		` message_type { name: "E" }`+
		` service { name: "S" method { name: "Get" input_type: ".core.v1.M" output_type: ".core.v1.M" } }`+
		` service { name: "PlatformHostService" method { name: "Read" input_type: ".core.v1.M" output_type: ".core.v1.M" }`+
		` method { name: "Clear" input_type: ".core.v1.E" output_type: ".core.v1.E" } }`, nil))
	if err := generateGolang(gen, listGenerated(gen)); err != nil {
		t.Fatal(err)
	}
	if err := emit(gen, listGenerated(gen), swift{}); err != nil {
		t.Fatal(err)
	}
	if err := emit(gen, listGenerated(gen), kotlin{pkg: "p"}); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range gen.Response().File {
		out[f.GetName()] = f.GetContent()
	}
	for name, want := range map[string][]string{
		"t/v1/dispatch.codegen.go": {
			"type Services struct {\n\tS S\n}",
			"type PlatformHostService interface {\n\tRead(ctx context.Context, req *M) (*M, error)\n" +
				"\tClear(ctx context.Context, req *E) (*E, error)\n}",
			"func NewPlatformHostServiceClient(call func(procedure string, request []byte) ([]byte, error)) PlatformHostService {",
			"return hostCall(ctx, c, PlatformHostServiceReadProcedure, req, &M{})",
			"func (UnimplementedS) Get(context.Context, *M) (*M, error) {\n" +
				"\treturn nil, fmt.Errorf(\"%s: %w\", SGetProcedure, errors.ErrUnsupported)\n}",
		},
		"CoreAPI.swift": {
			"public protocol CoreAPI: Sendable {\n    func get(_ request: M) async throws -> M\n}",
			"public protocol PlatformHost: Sendable {\n    func read(_ request: M) throws -> M\n    func clear() throws\n}",
			"        case \"/core.v1.PlatformHostService/Clear\":\n            try clear()\n            return E().encoded()\n",
			"public var onRead: @Sendable (M) throws -> M = { _ in throw CoreAPIError.unimplemented(\"read\") }",
		},
		"kotlin/p/CoreAPI.kt": {
			"interface CoreAPI {\n    suspend fun get(request: M): M\n}",
			"interface PlatformHost {\n    fun read(request: M): M\n    fun clear()\n}",
			"\"/core.v1.PlatformHostService/Read\" -> encode(read(M.read(ProtoReader(request))), M)",
			"var onClear: () -> Unit = { throw CoreAPIException.Unimplemented(\"clear\") }",
		},
	} {
		for _, w := range want {
			if !strings.Contains(out[name], w) {
				t.Errorf("%s lacks %q:\n%s", name, w, out[name])
			}
		}
	}
	if strings.Contains(out["t/v1/dispatch.codegen.go"], "case PlatformHostService") {
		t.Errorf("Call dispatches the platform host's methods:\n%s", out["t/v1/dispatch.codegen.go"])
	}
	if strings.Contains(out["t/v1/dispatch.codegen.go"], "func (UnimplementedPlatformHostService) Read") {
		t.Errorf("an Unimplemented stub implements the platform host:\n%s", out["t/v1/dispatch.codegen.go"])
	}
}

// The lifecycle service is the platform adapter's to call, not the screens': the apps get it as a protocol or interface
// of its own, with its client and fake, and CoreAPI lacks its methods, so a screen cannot compile a lifecycle call. In
// Swift its methods are not async: each hands its call over before it returns and returns the answer to come, decoded
// when the response has fields and discarded when it has none, and the fake records the hand-off as its method is
// called.
func TestTheLifecycleServiceIsItsOwnTypeApartFromCoreAPI(t *testing.T) {
	t.Parallel()
	gen := buildPlugin(t, fixture.BuildProto(t, "core.v1", `message_type { name: "M" `+formatField("a", 1, "TYPE_STRING")+` }`+
		` message_type { name: "E" }`+
		` service { name: "S" method { name: "Get" input_type: ".core.v1.M" output_type: ".core.v1.M" } }`+
		` service { name: "LifecycleService" method { name: "Start" input_type: ".core.v1.M" output_type: ".core.v1.M" }`+
		` method { name: "Foreground" input_type: ".core.v1.E" output_type: ".core.v1.E" } }`, nil))
	if err := emit(gen, listGenerated(gen), swift{}); err != nil {
		t.Fatal(err)
	}
	if err := emit(gen, listGenerated(gen), kotlin{pkg: "p"}); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range gen.Response().File {
		out[f.GetName()] = f.GetContent()
	}
	for name, tc := range map[string]struct{ want, refuse []string }{
		"CoreAPI.swift": {
			want: []string{
				"public protocol CoreAPI: Sendable {\n    func get(_ request: M) async throws -> M\n}",
				"public protocol LifecycleService: Sendable {\n    func start(_ request: M) -> CoreAnswer<M>\n    func foreground() -> CoreAnswer<Void>\n}",
				"public struct LifecycleServiceClient: LifecycleService {",
				"transport.handOver(\"/core.v1.LifecycleService/Start\", request, M.self)\n",
				"transport.handOver(\"/core.v1.LifecycleService/Foreground\", E(), E.self).map { _ in }",
				"public var onStart: @Sendable (M) async throws -> M = { _ in throw CoreAPIError.unimplemented(\"start\") }",
				"public struct FakeLifecycleService: LifecycleService {",
				"public var onForeground: @Sendable () async throws -> Void = { throw CoreAPIError.unimplemented(\"foreground\") }",
				"public func foreground() -> CoreAnswer<Void> {\n        handOffs.record(\"foreground\")\n        return CoreAnswer { try await onForeground() }\n    }",
			},
			refuse: []string{"func start(", "LifecycleService/Start"},
		},
		"kotlin/p/CoreAPI.kt": {
			want: []string{
				"interface CoreAPI {\n    suspend fun get(request: M): M\n}",
				"interface LifecycleService {\n    suspend fun start(request: M): M\n    suspend fun foreground()\n}",
				"class LifecycleServiceClient(private val transport: CoreTransport) : LifecycleService {",
				"transport.unary(\"/core.v1.LifecycleService/Start\", request, M, M)",
				"class FakeLifecycleService : LifecycleService {",
				"var onForeground: suspend () -> Unit = { throw CoreAPIException.Unimplemented(\"foreground\") }",
			},
			refuse: []string{"fun start(", "LifecycleService/Start"},
		},
	} {
		for _, w := range tc.want {
			if !strings.Contains(out[name], w) {
				t.Errorf("%s lacks %q:\n%s", name, w, out[name])
			}
		}
		// The text before the lifecycle service is CoreAPI, its client and its fake.
		core, _, _ := strings.Cut(out[name], "LifecycleService")
		for _, r := range tc.refuse {
			if strings.Contains(core, r) {
				t.Errorf("%s: CoreAPI carries %q:\n%s", name, r, core)
			}
		}
	}
}

// The plugin supports only the shapes schema/ uses; anything else fails, naming the element and the rule.
func TestUnsupportedShapesFailNamingTheRule(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ body, want string }{
		"oneof beside a field": {
			`message_type { name: "M" ` + formatField("a", 1, "TYPE_STRING") +
				` field { name: "b" number: 2 label: LABEL_OPTIONAL type: TYPE_STRING oneof_index: 0 } oneof_decl { name: "o" } }`,
			"t.v1.M: a oneof must be the message's only member",
		},
		"oneof case that is not a nested message": {
			`message_type { name: "M" field { name: "b" number: 1 label: LABEL_OPTIONAL type: TYPE_STRING oneof_index: 0 }` +
				` oneof_decl { name: "o" } }`,
			"t.v1.M.b: each case of a oneof must be a message nested in M",
		},
		"double": {`message_type { name: "M" ` + formatField("a", 1, "TYPE_DOUBLE") + ` }`, "t.v1.M.a: double is not supported"},
		"bytes":  {`message_type { name: "M" ` + formatField("a", 1, "TYPE_BYTES") + ` }`, "t.v1.M.a: bytes is not supported"},
		"repeated scalar": {
			`message_type { name: "M" field { name: "a" number: 1 label: LABEL_REPEATED type: TYPE_STRING } }`,
			"t.v1.M.a: repeated string is not supported; repeat a message",
		},
		// A scalar's absence is its zero, and an enum's is its UNSPECIFIED, which the apps refuse.
		"optional scalar": {
			`message_type { name: "M" field { name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_STRING oneof_index: 0` +
				` proto3_optional: true } oneof_decl { name: "_a" } }`,
			"t.v1.M.a: optional is supported only on a message or timestamp",
		},
		"optional enum": {
			`message_type { name: "M" field { name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_ENUM type_name: ".t.v1.E"` +
				` oneof_index: 0 proto3_optional: true } oneof_decl { name: "_a" } }` +
				` enum_type { name: "E" value { name: "E_UNSPECIFIED" number: 0 } }`,
			"t.v1.M.a: optional is supported only on a message or timestamp",
		},
		// An optional field's synthetic oneof is protobuf's, so beside a oneof of ours it is still a field beside it.
		"oneof beside an optional message": {
			`message_type { name: "M" ` + formatOptionalMessage("a", 1, 1) +
				` field { name: "b" number: 2 label: LABEL_OPTIONAL type: TYPE_MESSAGE type_name: ".t.v1.M.B" oneof_index: 0 }` +
				` oneof_decl { name: "o" } oneof_decl { name: "_a" } nested_type { name: "B" } } message_type { name: "N" }`,
			"t.v1.M: a oneof must be the message's only member",
		},
		"client streaming": {
			`message_type { name: "M" } service { name: "S" method { name: "Up" input_type: ".t.v1.M" output_type: ".t.v1.M"` +
				` client_streaming: true } }`,
			"t.v1.S.Up: client streaming is not supported",
		},
		"two methods with one client name": {
			`message_type { name: "M" } service { name: "S" method { name: "Get" input_type: ".t.v1.M" output_type: ".t.v1.M" } }` +
				` service { name: "T" method { name: "Get" input_type: ".t.v1.M" output_type: ".t.v1.M" } }`,
			"t.v1.T.Get and t.v1.S.Get share the client name get",
		},
		"observed response of another shape": {
			formatObserved(formatField("snapshot", 1, "TYPE_BOOL")),
			"t.v1.S.Watch: Res must be `bool snapshot = 1; repeated <Row> rows = 2; repeated RowChange changes = 3;`",
		},
		// A stored description would stand in for the redacting printer it shares a name with.
		"a field named as Swift's printer": {
			`message_type { name: "M" ` + formatField("description", 1, "TYPE_STRING") + ` }`,
			"t.v1.M.description: a field may not be named description, which Swift's printers use",
		},
		"a field named as Swift's debug printer": {
			`message_type { name: "M" field { name: "debug_description" json_name: "debugDescription" number: 1` +
				` label: LABEL_OPTIONAL type: TYPE_STRING } }`,
			"t.v1.M.debug_description: a field may not be named debugDescription, which Swift's printers use",
		},
		"a platform host method that streams": {
			`message_type { name: "M" } service { name: "PlatformHostService" method { name: "Watch"` +
				` input_type: ".t.v1.M" output_type: ".t.v1.M" server_streaming: true } }`,
			"t.v1.PlatformHostService.Watch: the platform host's methods answer once",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			gen := newPlugin(t, tc.body)
			_, err := buildAPI(listGenerated(gen))
			if err == nil || err.Error() != tc.want {
				t.Errorf("got %v\nwant %s", err, tc.want)
			}
		})
	}
}

// formatOptionalMessage returns an optional field of message N, in the synthetic oneof whose index is oneof: protoc's
// descriptor for `optional N name = number;`.
func formatOptionalMessage(name string, number, oneof int) string {
	return fmt.Sprintf(`field { name: %q json_name: %q number: %d label: LABEL_OPTIONAL type: TYPE_MESSAGE`+
		` type_name: ".t.v1.N" oneof_index: %d proto3_optional: true }`, name, name, number, oneof)
}

// An optional message decodes without the field, as Kotlin's null and Swift's nil, and writes nothing when absent;
// every other message field is still required. A message whose only field is optional is a struct, not a oneof.
func TestAnOptionalMessageMayBeAbsent(t *testing.T) {
	t.Parallel()
	gen := newPlugin(t, `message_type { name: "M" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL`+
		` type: TYPE_MESSAGE type_name: ".t.v1.N" } `+formatOptionalMessage("b", 2, 0)+` oneof_decl { name: "_b" } }`+
		` message_type { name: "Only" `+formatOptionalMessage("b", 1, 0)+` oneof_decl { name: "_b" } }`+
		` message_type { name: "N" `+formatField("c", 1, "TYPE_STRING")+` }`)
	if err := emit(gen, listGenerated(gen), swift{}); err != nil {
		t.Fatal(err)
	}
	if err := emit(gen, listGenerated(gen), kotlin{pkg: "p"}); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range gen.Response().File {
		out[f.GetName()] = f.GetContent()
	}
	for name, wants := range map[string][]string{
		"kotlin/p/T.kt": {
			"    val a: N,\n    val b: N? = null,\n",
			"return M(a = required(a, \"t.v1.M.a\"), b = b)",
			"value.b?.let { w.message(2, it, N) }",
			"data class Only(\n    val b: N? = null,\n)",
			"return Only(b = b)",
		},
		"T.swift": {
			"    public var a: N\n    public var b: N?\n",
			"public init(a: N, b: N? = nil)",
			"self.init(a: try required(a, \"t.v1.M.a\"), b: b)",
			"if let v = b { w.message(2, v) }",
			"public struct Only: Hashable, Sendable {",
		},
	} {
		for _, w := range wants {
			if !strings.Contains(out[name], w) {
				t.Errorf("%s lacks %q:\n%s", name, w, out[name])
			}
		}
	}
}

func TestEveryGeneratorRefusesWhatTheModelRefuses(t *testing.T) {
	t.Parallel()
	gen := newPlugin(t, `message_type { name: "M" `+formatField("a", 1, "TYPE_DOUBLE")+` }`)
	for name, run := range map[string]func() error{
		"go":     func() error { return generateGolang(gen, listGenerated(gen)) },
		"swift":  func() error { return emit(gen, listGenerated(gen), swift{}) },
		"kotlin": func() error { return emit(gen, listGenerated(gen), kotlin{pkg: "p"}) },
	} {
		if err := run(); err == nil || !strings.Contains(err.Error(), "double is not supported") {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestEnumsAreClosedAndCasesLoseTheirPrefix(t *testing.T) {
	t.Parallel()
	gen := newPlugin(t, `enum_type { name: "MessageStatus" value { name: "MESSAGE_STATUS_UNSPECIFIED" number: 0 }`+
		` value { name: "MESSAGE_STATUS_WAITING_NETWORK" number: 2 } }`)
	if err := emit(gen, listGenerated(gen), swift{}); err != nil {
		t.Fatal(err)
	}
	if err := emit(gen, listGenerated(gen), kotlin{pkg: "p"}); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range gen.Response().File {
		out[f.GetName()] = f.GetContent()
	}
	for name, want := range map[string]string{
		"T.swift":             "public enum MessageStatus: Int32, CaseIterable, Hashable, Sendable, ProtoEnum {\n    case waitingNetwork = 2\n}",
		"kotlin/p/T.kt":       "enum class MessageStatus(override val number: Int) : ProtoEnum {\n    WAITING_NETWORK(2),\n}",
		"Runtime.swift":       "public enum Observed<Row: ObservedRow>",
		"kotlin/p/CoreAPI.kt": "interface CoreAPI {\n}",
	} {
		if !strings.Contains(out[name], want) {
			t.Errorf("%s lacks %q:\n%s", name, want, out[name])
		}
	}
}

// A Swift case named none, of an enum or a sealed message, takes "no" and its enum's name, so .none on an optional of
// it can only mean Optional.none. Kotlin, whose optionals are null, keeps NONE.
func TestNoSwiftCaseIsNamedLikeOptionalNone(t *testing.T) {
	t.Parallel()
	gen := newPlugin(t, `enum_type { name: "MemoryMark" value { name: "MEMORY_MARK_UNSPECIFIED" number: 0 }`+
		` value { name: "MEMORY_MARK_NONE" number: 1 } }`+
		` message_type { name: "Reply"`+
		` field { name: "none" json_name: "none" number: 1 label: LABEL_OPTIONAL type: TYPE_MESSAGE type_name: ".t.v1.Reply.None" oneof_index: 0 }`+
		` field { name: "quote" json_name: "quote" number: 2 label: LABEL_OPTIONAL type: TYPE_MESSAGE type_name: ".t.v1.Reply.Quote" oneof_index: 0 }`+
		` nested_type { name: "None" } nested_type { name: "Quote" } oneof_decl { name: "reply" } }`)
	if err := emit(gen, listGenerated(gen), swift{}); err != nil {
		t.Fatal(err)
	}
	if err := emit(gen, listGenerated(gen), kotlin{pkg: "p"}); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range gen.Response().File {
		out[f.GetName()] = f.GetContent()
	}
	for _, want := range []string{
		"public enum MemoryMark: Int32, CaseIterable, Hashable, Sendable, ProtoEnum {\n    case noMemoryMark = 1\n}",
		"public enum Reply: Hashable, Sendable {\n    case noReply\n",
		"case 1: try r.skip(tag.wire); value = .noReply",
		"case .noReply: w.empty(1)",
	} {
		if !strings.Contains(out["T.swift"], want) {
			t.Errorf("T.swift lacks %q:\n%s", want, out["T.swift"])
		}
	}
	if want := "    NONE(1),\n"; !strings.Contains(out["kotlin/p/T.kt"], want) {
		t.Errorf("T.kt lacks %q:\n%s", want, out["kotlin/p/T.kt"])
	}
}

// The apps' printers show a field only when it declares NONE, or holds no text and declares nothing. Every other field
// prints as shared/sensitive's Redacted, as its types do on the server: content, an identifier, text that declares
// nothing, and a level this build does not know. The Swift runtime's Redacted prints the same text. A struct or data
// class with no such field keeps the language's printers. WireTest.kt and WireTests.swift print real values every way
// the languages print.
func TestPrintersShowOnlyFieldsDeclaredNone(t *testing.T) {
	t.Parallel()
	gen := buildPlugin(t, fixture.BuildProto(t, "t.v1", `message_type { name: "Grant" `+formatField("token", 1, "TYPE_STRING")+
		formatField("key", 2, "TYPE_STRING")+formatField("kind", 3, "TYPE_STRING")+formatField("note", 4, "TYPE_STRING")+
		formatField("count", 5, "TYPE_INT32")+formatField("level", 6, "TYPE_STRING")+` } message_type { name: "Plain" `+
		formatField("kind", 1, "TYPE_STRING")+formatField("count", 2, "TYPE_INT32")+` }`, map[string]privacyv1.Sensitivity{
		"Grant.token": content, "Grant.key": identifier, "Grant.kind": none, "Grant.level": fixture.NewerProtoLevel,
		"Plain.kind": none,
	}))
	if err := emit(gen, listGenerated(gen), swift{}); err != nil {
		t.Fatal(err)
	}
	if err := emit(gen, listGenerated(gen), kotlin{pkg: "p"}); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range gen.Response().File {
		out[f.GetName()] = f.GetContent()
	}
	for name, want := range map[string]string{
		"T.swift": "extension Grant: Redacting {\n    public var customMirror: Mirror {\n" +
			"        Mirror(self, children: [\"token\": Redacted(), \"key\": Redacted(), \"kind\": kind, \"note\": Redacted()," +
			" \"count\": count, \"level\": Redacted()], displayStyle: .struct)\n    }\n}",
		"kotlin/p/T.kt": fmt.Sprintf("override fun toString(): String = "+
			"\"Grant(token=%[1]s, key=%[1]s, kind=${kind}, note=%[1]s, count=${count}, level=%[1]s)\"", sensitive.Redacted),
		"Runtime.swift": fmt.Sprintf("let redactedText = %q\n", sensitive.Redacted),
	} {
		if !strings.Contains(out[name], want) {
			t.Errorf("%s lacks %q:\n%s", name, want, out[name])
		}
	}
	for name, plain := range map[string]string{"T.swift": "extension Plain: Redacting", "kotlin/p/T.kt": "\"Plain("} {
		if strings.Contains(out[name], plain) {
			t.Errorf("%s redacts Plain, whose fields all print:\n%s", name, out[name])
		}
	}
}

func TestDeepLinksNameEveryFieldOnceAndEveryCaseOrNone(t *testing.T) {
	t.Parallel()
	const route = `message_type { name: "Route"` +
		` field { name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_MESSAGE type_name: ".routes.v1.Route.A" oneof_index: 0 }` +
		` field { name: "b" number: 2 label: LABEL_OPTIONAL type: TYPE_MESSAGE type_name: ".routes.v1.Route.B" oneof_index: 0 }` +
		` nested_type { name: "A" } nested_type { name: "B" field { name: "id" json_name: "id" number: 1` +
		` label: LABEL_OPTIONAL type: TYPE_STRING } } oneof_decl { name: "route" } }`
	// links is the route with each case's (routes.v1.deep_link) set.
	links := func(paths ...string) *descriptorpb.FileDescriptorProto {
		f := fixture.BuildProto(t, "routes.v1", route, nil)
		for i, path := range paths {
			o := &descriptorpb.MessageOptions{}
			proto.SetExtension(o, routesv1.E_DeepLink, path)
			f.MessageType[0].NestedType[i].Options = o
		}
		return f
	}
	for path, want := range map[string]string{
		"/b":           `routes.v1.Route.B: "/b" must name every field`,
		"/b/{id}/{id}": `routes.v1.Route.B: {id} in "/b/{id}/{id}" is not a string field used once`,
		"/b/{nope}":    `routes.v1.Route.B: {nope} in "/b/{nope}" is not a string field used once`,
		"/b/{id}":      "",
	} {
		gen := buildPlugin(t, links("/a", path))
		err := emit(gen, listGenerated(gen), swift{})
		if (err == nil) != (want == "") || err != nil && err.Error() != want {
			t.Errorf("%s: got %v, want %q", path, err, want)
		}
	}
	gen := buildPlugin(t, links("/a"))
	err := emit(gen, listGenerated(gen), kotlin{pkg: "p"})
	if err == nil || err.Error() != "routes.v1.Route: every case needs a deep link, or none" {
		t.Errorf("a route with one link: %v", err)
	}
}
