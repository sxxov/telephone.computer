package main

import (
	"fmt"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"

	"telephone.computer/shared/sensitive"
	"telephone.computer/tools/codegen/lang"
	"telephone.computer/tools/internal/privacy"
)

type swift struct{}

func (swift) runtime() map[string]string {
	return map[string]string{
		"Runtime.swift": runtimeFile("Runtime.swift") + fmt.Sprintf(swiftRedactedText, sensitive.Redacted),
		"Wire.swift":    runtimeFile("Wire.swift"),
	}
}

// swiftRedactedText ends the Swift runtime with what its Redacted prints, from shared/sensitive's Redacted, so the
// apps print what the server's sensitive types do.
const swiftRedactedText = `
/// redactedText is what Redacted prints: shared/sensitive's Redacted, which the plugin writes here.
let redactedText = %q
`

func (swift) file(a *api, f *protogen.File) (string, string, error) {
	var b strings.Builder
	fmt.Fprintf(&b, "%s\n// Source: %s\n\nimport Foundation\n", formatHeader("//"), f.Desc.Path())
	for _, e := range f.Enums {
		facts, err := planFacts(e)
		if err != nil {
			return "", "", err
		}
		swiftEnum(&b, e, "")
		if facts != nil {
			swiftPlanAccessors(&b, e, facts)
		}
	}
	for _, m := range f.Messages {
		swiftType(&b, a, m, "")
	}
	err := visitMessages(f.Messages, func(m *protogen.Message) error {
		if !a.isDropped(m) {
			swiftCodec(&b, m)
			swiftBounds(&b, m)
		}
		if redacts(m) {
			swiftRedacting(&b, m)
		}
		return nil
	})
	for _, m := range f.Messages {
		if err := deepLinks(m, &b, swiftDeepLink); err != nil {
			return "", "", err
		}
	}
	return formatPascal(f) + ".swift", b.String(), err
}

func swiftEnum(b *strings.Builder, e *protogen.Enum, in string) {
	fmt.Fprintf(b, "\n%spublic enum %s: Int32, CaseIterable, Hashable, Sendable, ProtoEnum {\n",
		lang.Doc(string(e.Comments.Leading), in, "///")+in, e.Desc.Name())
	for _, v := range listCases(e) {
		fmt.Fprintf(b, "%s%s    case %s = %d\n", lang.Doc(string(v.Comments.Leading), in+"    ", "///"), in,
			swiftCase(string(e.Desc.Name()), lowerCamel(formatCaseName(e, v))), v.Desc.Number())
	}
	fmt.Fprintf(b, "%s}\n", in)
}

// swiftType writes a message as a struct, or a sealed message as an enum, with its nested types inside. A struct's
// codec, and its redaction when it has fields it may not print, follow as extensions.
func swiftType(b *strings.Builder, a *api, m *protogen.Message, in string) {
	name, conform := m.Desc.Name(), "Hashable, Sendable"
	if a.rows[m.Desc.FullName()] {
		conform = "ObservedRow"
	}
	if a.responses[m.Desc.FullName()] != nil {
		conform += ", ObservedResponse"
	}
	if isSealed(m.Desc) {
		fmt.Fprintf(b, "\n%s%spublic enum %s: %s {\n", lang.Doc(string(m.Comments.Leading), in, "///"), in, name, conform)
		for _, f := range m.Fields {
			payload := "(" + string(f.Message.Desc.Name()) + ")"
			if isPayloadless(f) {
				payload = ""
			}
			fmt.Fprintf(b, "%s%s    case %s%s\n", lang.Doc(string(findCaseDoc(f)), in+"    ", "///"), in, swiftSealedCase(f), payload)
		}
	} else {
		fmt.Fprintf(b, "\n%s%spublic struct %s: %s {\n", lang.Doc(string(m.Comments.Leading), in, "///"), in, name, conform)
		var params, sets []string
		for _, f := range m.Fields {
			n, t := swiftName(f.Desc.JSONName()), swiftField(f)
			if isOptional(f) {
				t += "?"
			}
			fmt.Fprintf(b, "%s%s    public var %s: %s\n", lang.Doc(string(f.Comments.Leading), in+"    ", "///"), in, n, t)
			if isOptional(f) {
				t += " = nil"
			} else if zero := swiftZero(f); zero != "" {
				t += " = " + zero
			}
			params = append(params, n+": "+t)
			sets = append(sets, fmt.Sprintf("%s        self.%s = %s\n", in, n, n))
		}
		if len(m.Fields) == 0 {
			fmt.Fprintf(b, "%s    public init() {}\n", in)
		} else {
			fmt.Fprintf(b, "\n%s    public init(%s) {\n%s%s    }\n", in, strings.Join(params, ", "), strings.Join(sets, ""), in)
		}
	}
	for _, e := range m.Enums {
		swiftEnum(b, e, in+"    ")
	}
	for _, n := range m.Messages {
		if !a.isDropped(n) {
			swiftType(b, a, n, in+"    ")
		}
	}
	fmt.Fprintf(b, "%s}\n", in)
}

func swiftField(f *protogen.Field) string {
	t := ""
	switch {
	case f.Message != nil && f.Message.Desc.FullName() == privacy.Timestamp:
		t = "Date"
	case f.Message != nil:
		t = formatTypeName(f.Message.Desc)
	case f.Enum != nil:
		t = formatTypeName(f.Enum.Desc)
	default:
		t = scalars[f.Desc.Kind()].swift
	}
	if f.Desc.IsList() {
		return "[" + t + "]"
	}
	return t
}

// swiftZero is a field's default in init, or "" for one the caller must pass: an enum or a message.
func swiftZero(f *protogen.Field) string {
	switch {
	case f.Desc.IsList():
		return "[]"
	case f.Message != nil || f.Enum != nil:
		return ""
	}
	return scalars[f.Desc.Kind()].swiftZero
}

// swiftCodec writes a message's ProtoMessage conformance: decode, failing on a missing enum, message or case, with an
// optional message nil when absent.
func swiftCodec(b *strings.Builder, m *protogen.Message) {
	name := formatTypeName(m.Desc)
	fmt.Fprintf(b, "\nextension %s: ProtoMessage {\n    init(proto r: inout ProtoReader) throws {\n", name)
	if len(m.Fields) == 0 {
		b.WriteString("        while let tag = try r.next() { try r.skip(tag.wire) }\n        self.init()\n    }\n\n" +
			"    func write(to w: inout ProtoWriter) {}\n}\n")
		return
	}
	var reads, writes, args []string
	if isSealed(m.Desc) {
		b.WriteString("        var value: Self? = nil\n")
		for _, f := range m.Fields {
			n, num := swiftSealedCase(f), f.Desc.Number()
			if isPayloadless(f) {
				reads = append(reads, fmt.Sprintf("case %d: try r.skip(tag.wire); value = .%s", num, n))
				writes = append(writes, fmt.Sprintf("case .%s: w.empty(%d)", n, num))
			} else {
				reads = append(reads, fmt.Sprintf("case %d: value = .%s(try r.message(%s.self))", num, n, formatTypeName(f.Message.Desc)))
				writes = append(writes, fmt.Sprintf("case .%s(let v): w.message(%d, v)", n, num))
			}
		}
		args = []string{fmt.Sprintf("try required(value, %q)", m.Oneofs[0].Desc.FullName())}
	} else {
		for _, f := range m.Fields {
			n, num, read := swiftName(f.Desc.JSONName()), f.Desc.Number(), swiftRead(f)
			zero := swiftZero(f)
			switch {
			case isOptional(f):
				fmt.Fprintf(b, "        var %s: %s? = nil\n", n, swiftField(f))
				args = append(args, n+": "+n)
			case zero == "":
				fmt.Fprintf(b, "        var %s: %s? = nil\n", n, swiftField(f))
				args = append(args, fmt.Sprintf("%s: try required(%s, %q)", n, n, f.Desc.FullName()))
			default:
				fmt.Fprintf(b, "        var %s: %s = %s\n", n, swiftField(f), zero)
				args = append(args, n+": "+n)
			}
			switch {
			case f.Desc.IsList():
				reads = append(reads, fmt.Sprintf("case %d: %s.append(%s)", num, n, read))
				writes = append(writes, fmt.Sprintf("for v in %s { w.message(%d, v) }", n, num))
			case isOptional(f):
				reads = append(reads, fmt.Sprintf("case %d: %s = %s", num, n, read))
				writes = append(writes, fmt.Sprintf("if let v = %s { w.message(%d, v) }", n, num))
			default:
				reads = append(reads, fmt.Sprintf("case %d: %s = %s", num, n, read))
				writes = append(writes, fmt.Sprintf("w.%s(%d, %s)", swiftWriter(f), num, n))
			}
		}
	}
	fmt.Fprintf(b, "        while let tag = try r.next() {\n            switch tag.field {\n")
	for _, r := range reads {
		fmt.Fprintf(b, "            %s\n", r)
	}
	fmt.Fprintf(b, "            default: try r.skip(tag.wire)\n            }\n        }\n")
	if isSealed(m.Desc) {
		fmt.Fprintf(b, "        self = %s\n    }\n\n    func write(to w: inout ProtoWriter) {\n        switch self {\n", args[0])
		fmt.Fprintf(b, "        %s\n        }\n    }\n}\n", strings.Join(writes, "\n        "))
		return
	}
	fmt.Fprintf(b, "        self.init(%s)\n    }\n\n    func write(to w: inout ProtoWriter) {\n", strings.Join(args, ", "))
	fmt.Fprintf(b, "        %s\n    }\n}\n", strings.Join(writes, "\n        "))
}

// swiftRedacting writes the Redacting conformance of a struct with fields it may not print: a mirror that shows each
// as Redacted, from which the runtime prints its descriptions.
func swiftRedacting(b *strings.Builder, m *protogen.Message) {
	children := make([]string, 0, len(m.Fields))
	for _, f := range m.Fields {
		value := swiftName(f.Desc.JSONName())
		switch {
		case !privacy.IsPrintable(f.Desc):
			value = "Redacted()"
		case isOptional(f):
			// A child is Any, which an optional becomes only when it says so.
			value += " as Any"
		}
		children = append(children, fmt.Sprintf("%q: %s", f.Desc.JSONName(), value))
	}
	fmt.Fprintf(b, "\nextension %s: Redacting {\n    public var customMirror: Mirror {\n"+
		"        Mirror(self, children: [%s], displayStyle: .struct)\n    }\n}\n", formatTypeName(m.Desc), strings.Join(children, ", "))
}

func swiftRead(f *protogen.Field) string {
	switch {
	case f.Message != nil:
		return fmt.Sprintf("try r.message(%s.self)", strings.Trim(swiftField(f), "[]"))
	case f.Enum != nil:
		return fmt.Sprintf("try r.enumValue(%s.self)", formatTypeName(f.Enum.Desc))
	}
	return "try r." + scalars[f.Desc.Kind()].read + "()"
}

func swiftWriter(f *protogen.Field) string {
	switch {
	case f.Message != nil:
		return "message"
	case f.Enum != nil:
		return "enumValue"
	}
	return scalars[f.Desc.Kind()].read
}

func swiftName(s string) string {
	if lang.SwiftKeyword(s) {
		return "`" + s + "`"
	}
	return s
}

// swiftCase is the name of a case of the Swift enum named enum. A case named none, which Optional also has, takes
// "no" and the enum's name instead (MemoryMark's is noMemoryMark), so .none on an optional of the enum is never
// ambiguous.
func swiftCase(enum, name string) string {
	if name == "none" {
		return "no" + enum
	}
	return swiftName(name)
}

// swiftSealedCase is the case a sealed message's field becomes.
func swiftSealedCase(f *protogen.Field) string {
	return swiftCase(string(f.Parent.Desc.Name()), f.Desc.JSONName())
}
