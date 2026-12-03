package main

import (
	"strings"
	"testing"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/encoding/prototext"

	"telephone.computer/core/harness/golden"
)

// boundsSchema states a bound of each kind the apps' types hold: text by its length, a repeated message by its count,
// an unsigned and a signed number by their ranges, and a nested message's text, with a rule that states no number (a
// pattern) beside them. The fixture's BoundedRequest states the rest, which bounds.codegen.go beside it holds.
const boundsSchema = `message_type { name: "Note" ` +
	`field { name: "text" json_name: "text" number: 1 label: LABEL_OPTIONAL type: TYPE_STRING` +
	` options { [buf.validate.field] { string { min_len: 1 max_len: 4096 pattern: "^.*$" } } } }` +
	`field { name: "parts" json_name: "parts" number: 2 label: LABEL_REPEATED type: TYPE_MESSAGE` +
	` type_name: ".t.v1.Note.Part" options { [buf.validate.field] { repeated { max_items: 8 } } } }` +
	`field { name: "wait_ms" json_name: "waitMs" number: 3 label: LABEL_OPTIONAL type: TYPE_UINT32` +
	` options { [buf.validate.field] { uint32 { lte: 30000 } } } }` +
	`field { name: "offset" json_name: "offset" number: 4 label: LABEL_OPTIONAL type: TYPE_INT64` +
	` options { [buf.validate.field] { int64 { gt: -5 lt: 5 } } } }` +
	`nested_type { name: "Part" field { name: "id" json_name: "id" number: 1 label: LABEL_OPTIONAL type: TYPE_STRING` +
	` options { [buf.validate.field] { string { len: 64 } } } } } }`

// Each bound a message's rules state is a constant in Go, Swift and Kotlin, named for its message, field and rule, so
// callers read the schema's number and never copy it. testdata/bounds.txt holds what each language writes.
func TestEachBoundIsAConstantInEveryLanguage(t *testing.T) {
	t.Parallel()
	gen := newPlugin(t, boundsSchema)
	writeGoBounds(gen, listGenerated(gen))
	var written strings.Builder
	written.WriteString("== Go\n")
	for _, f := range gen.Response().File {
		written.WriteString(f.GetContent())
	}
	note := listGenerated(gen)[0].Messages[0]
	var swiftOut, kotlinOut strings.Builder
	for _, m := range append([]*protogen.Message{note}, note.Messages...) {
		writeSwiftBounds(&swiftOut, m)
		writeKotlinBounds(&kotlinOut, m, "        ")
	}
	written.WriteString("== Swift\n" + swiftOut.String() + "== Kotlin\n" + kotlinOut.String())
	golden.Check(t, "testdata/bounds.txt", []byte(written.String()))

	// Each app's file holds its bounds: Swift's in an extension of the struct, Kotlin's in the companion object.
	apps := newPlugin(t, boundsSchema)
	if err := emit(apps, listGenerated(apps), swift{}); err != nil {
		t.Fatal(err)
	}
	if err := emit(apps, listGenerated(apps), kotlin{pkg: "p"}); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range apps.Response().File {
		out[f.GetName()] = f.GetContent()
	}
	for name, want := range map[string]string{
		"T.swift":       "extension Note.Part {\n    /// The (buf.validate.field).string.len of id.\n    public static let idLen: Int = 64\n}",
		"kotlin/p/T.kt": "    companion object : ProtoCodec<Note> {\n        // The (buf.validate.field).string.min_len of text.\n",
	} {
		if !strings.Contains(out[name], want) {
			t.Errorf("%s lacks %q:\n%s", name, want, out[name])
		}
	}
}

// Kotlin's Int and Long are signed, so a bound an unsigned field states past them fails Kotlin's output, naming it.
func TestKotlinRefusesABoundItsTypeCannotHold(t *testing.T) {
	t.Parallel()
	gen := newPlugin(t, `message_type { name: "M" field { name: "n" json_name: "n" number: 1 label: LABEL_OPTIONAL`+
		` type: TYPE_UINT32 options { [buf.validate.field] { uint32 { lte: 4294967295 } } } } }`)
	err := emit(gen, listGenerated(gen), kotlin{pkg: "p"})
	if want := "t.v1.M.n: its uint32.lte, 4294967295, is past Kotlin's Int"; err == nil || err.Error() != want {
		t.Errorf("kotlin: %v; want %q", err, want)
	}
	if err := emit(gen, listGenerated(gen), swift{}); err != nil {
		t.Errorf("swift: %v; want UInt32 to hold it", err)
	}
}

// A timestamp's or a duration's range is a message, which no number literal spells, so it is no bound; the rules
// beside it still are.
func TestATimestampsRangeIsNoBound(t *testing.T) {
	t.Parallel()
	rules := &validate.FieldRules{}
	if err := prototext.Unmarshal([]byte(`repeated { max_items: 2 items { timestamp { gt { seconds: 1 } } } }`),
		rules); err != nil {
		t.Fatal(err)
	}
	bounds := collectRuleBounds(nil, rules, "", "")
	if len(bounds) != 1 || bounds[0].rule != "max_items" || bounds[0].formatLiteral() != "2" {
		t.Errorf("bounds = %+v; want only repeated.max_items, 2", bounds)
	}
}
