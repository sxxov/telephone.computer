package main

import (
	"fmt"
	"strconv"
	"testing"

	"google.golang.org/protobuf/reflect/protoreflect"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// The fixture's BoundedRequest at its most, field by field. As binary, each field's tag, then its length or value:
// name 1+1+32 (eight runes of four bytes), code 1+1+16, both 1+1+10, blob 1+1+10, tags 3×(1+1+16), counts 1+1+20
// packed or 2×(1+10) not, kind 1+10 and flag 1+1 and small 1+5 as varints, at 1+1+22 (two negative varints with their
// tags), inner 1+1+(1+1+12), token 1+1+16: 229. As JSON, each "name": and its value, the braces, and a comma and a
// space between each two of the twelve fields: name 7+2+48 (six bytes a rune), code 7+2+96, both 7+2+48, blob 7+18
// (base64), tags 7+2+3×26+2×2, counts 9+2+2×22+2, kind 7+18 ("KIND_UNSPECIFIED"), flag 7+5, small 8+10, at 5+32,
// inner 8+(2+7+20), token 8+26, then 2+11×2: 579.
func TestAReadLimitIsTheLargerOfTheLargestBinaryAndJSON(t *testing.T) {
	t.Parallel()
	md := (&fixturev1.BoundedRequest{}).ProtoReflect().Descriptor()
	s, err := measureMessage(md, map[protoreflect.FullName]bool{})
	if err != nil || s != (size{binary: 229, json: 579}) {
		t.Errorf("BoundedRequest's most = %+v, %v; want 229 as binary and 579 as JSON", s, err)
	}
	if n, err := readLimit(md); err != nil || n != 579 {
		t.Errorf("readLimit(BoundedRequest) = %d, %v; want 579", n, err)
	}
}

// A request any field of which no rule bounds has no read limit, and the error names the field and why. An empty
// request takes "{}", a number its widest, and a UUID its 36 runes.
func TestAReadLimitNeedsEveryFieldBounded(t *testing.T) {
	t.Parallel()
	const (
		ruled = `field { name: "a" json_name: "a" number: 1 label: %s type: TYPE_STRING` +
			` options { [buf.validate.field] { %s } } }`
		request = `message_type { name: "Req" %s }` +
			` service { name: "S" method { name: "Do" input_type: ".t.v1.Req" output_type: ".t.v1.Req" } }`
	)
	for _, tc := range []struct{ name, fields, want string }{
		{"text with no length", formatField("a", 1, "TYPE_STRING"), "t.v1.Req.a bounds no length"},
		{"bytes with no length", formatField("a", 1, "TYPE_BYTES"), "t.v1.Req.a bounds no length"},
		{"text bounded by a pattern alone", fmt.Sprintf(ruled, "LABEL_OPTIONAL", `string { pattern: "^a$" }`),
			"t.v1.Req.a bounds no length"},
		{"rules that are ignored", fmt.Sprintf(ruled, "LABEL_OPTIONAL", `string { max_len: 4 } ignore: IGNORE_ALWAYS`),
			"t.v1.Req.a ignores its rules"},
		{"items with no count", fmt.Sprintf(ruled, "LABEL_REPEATED", `repeated { items { string { max_len: 4 } } }`),
			"t.v1.Req.a bounds no count"},
		{"a message that holds itself", `field { name: "self" json_name: "self" number: 1 label: LABEL_OPTIONAL ` +
			`type: TYPE_MESSAGE type_name: ".t.v1.Req" }`, "t.v1.Req holds itself"},
		{"an empty request", "", "2"},
		{"a number", formatField("a", 1, "TYPE_UINT32"), "16"}, // {"a":4294967295}
		// {"a":"…"}: 36 runes of six bytes each as JSON, which a decoder that takes escapes reads as the UUID.
		{"a UUID", fmt.Sprintf(ruled, "LABEL_OPTIONAL", `string { uuid: true }`), "224"},
		{"a UUID with a longer length", fmt.Sprintf(ruled, "LABEL_OPTIONAL", `string { uuid: true max_len: 64 }`), "224"},
	} {
		gen := newPlugin(t, fmt.Sprintf(request, tc.fields))
		n, err := readLimit(gen.Files[len(gen.Files)-1].Messages[0].Desc)
		got := strconv.Itoa(n)
		if err != nil {
			got = err.Error()
		}
		if got != tc.want {
			t.Errorf("%s: read limit %q, want %q", tc.name, got, tc.want)
		}
	}
}
