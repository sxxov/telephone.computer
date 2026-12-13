package main

import (
	"fmt"
	"strings"
	"testing"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/fixture"
)

// writeServer runs go-server over a file of body whose fields declare levels, and returns its output, or the error it
// failed with.
func writeServer(t *testing.T, body string, levels map[string]privacyv1.Sensitivity) string {
	t.Helper()
	gen := buildPlugin(t, fixture.BuildProto(t, "t.v1", body, levels))
	if err := writeGoserver(gen, listGenerated(gen), "x/gen"); err != nil {
		return err.Error()
	}
	var got strings.Builder
	for _, f := range gen.Response().GetFile() {
		got.WriteString(f.GetContent())
	}
	return got.String()
}

// A method whose response holds content at any depth returns a reply struct whose content is a sensitive.Text, and
// the Connect handler converts it, revealing the text only there, once the handler has returned. A response that holds
// none is the proto message still, as there is nothing to convert.
func TestAResponseHoldingContentIsAReplyTheHandlerConverts(t *testing.T) {
	t.Parallel()
	const (
		field = `field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_%s }`
		own   = `message_type { name: "Res" ` + field + ` }`
		deep  = `message_type { name: "Inner" ` + field + ` } message_type { name: "Res" field { name: "inner"` +
			` json_name: "inner" number: 1 label: LABEL_REPEATED type: TYPE_MESSAGE type_name: ".t.v1.Inner" } }`
		service = ` message_type { name: "Req" } service { name: "S" method { name: "Do" input_type: ".t.v1.Req"` +
			` output_type: ".t.v1.Res" } }`
	)
	declares := map[string]string{own: "Res.a", deep: "Inner.a"}
	for _, tc := range []struct {
		name, response, kind string
		level                privacyv1.Sensitivity
		reply                bool
		want                 []string
	}{
		{"content of its own", own, "STRING", content, true, []string{
			"Do(ctx context.Context, req Req) (Res, error)",
			"A sensitive.Text",
			"r, err := s.srv.Do(ctx, fromReq(req))\n\tif err != nil {\n\t\treturn nil, err\n\t}\n\treturn toRes(r), nil",
			"func toRes(r Res) *v1.Res {\n\treturn &v1.Res{\n\t\tA: sensitive.RevealText(r.A),\n\t}\n}",
			"// Res is t.v1.Res as a handler returns it.",
		}},
		{"text that declares nothing", own, "STRING", unset, true, []string{"A: sensitive.RevealText(r.A)"}},
		{"content in a message it holds", deep, "STRING", content, true, []string{
			"Do(ctx context.Context, req Req) (Res, error)",
			"Inner []Inner",
			"for _, v := range r.Inner {\n\t\tm.Inner = append(m.Inner, toInner(v))\n\t}",
			"func toInner(r Inner) *v1.Inner {\n\treturn &v1.Inner{\n\t\tA: sensitive.RevealText(r.A),\n\t}\n}",
		}},
		{"no content", own, "STRING", identifier, false, []string{
			"Do(ctx context.Context, req Req) (*v1.Res, error)",
			"return s.srv.Do(ctx, fromReq(req))",
		}},
		{"a secret and no content", own, "STRING", secret, false, []string{"Do(ctx context.Context, req Req) (*v1.Res, error)"}},
		{"content in bytes", own, "BYTES", content, true, []string{
			"t.v1.Res.a: content in bytes is not supported in a server reply yet",
		}},
	} {
		got := writeServer(t, fmt.Sprintf(tc.response, tc.kind)+service,
			map[string]privacyv1.Sensitivity{declares[tc.response]: tc.level})
		for _, want := range tc.want {
			if !strings.Contains(got, want) {
				t.Errorf("%s: want %q in\n%s", tc.name, want, got)
			}
		}
		if !tc.reply && strings.Contains(got, "func toRes") {
			t.Errorf("%s: a response with no content is converted:\n%s", tc.name, got)
		}
	}
}

// A secret beside content would need its converter to reveal a secret, which only the packages that issue one may: the
// reply is refused. Each field of a reply converts as the request structs type it, and a time the handler left zero
// leaves the response's unset.
func TestAReplyConvertsEachFieldAndRefusesASecret(t *testing.T) {
	t.Parallel()
	const service = ` message_type { name: "Req" } service { name: "S" method { name: "Do" input_type: ".t.v1.Req"` +
		` output_type: ".t.v1.Res" } }`
	withSecret := `message_type { name: "Res" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL` +
		` type: TYPE_STRING } field { name: "b" json_name: "b" number: 2 label: LABEL_OPTIONAL type: TYPE_STRING } }`
	got := writeServer(t, withSecret+service, map[string]privacyv1.Sensitivity{"Res.a": content, "Res.b": secret})
	if !strings.Contains(got, "t.v1.Res.b: a secret is not supported in a server reply") {
		t.Errorf("a reply holding a secret: got\n%s", got)
	}
	shapes := `message_type { name: "Res"` +
		` field { name: "text" json_name: "text" number: 1 label: LABEL_REPEATED type: TYPE_STRING }` +
		` field { name: "id" json_name: "id" number: 2 label: LABEL_OPTIONAL type: TYPE_STRING }` +
		` field { name: "count" json_name: "count" number: 3 label: LABEL_OPTIONAL type: TYPE_UINT32 }` +
		` field { name: "digest" json_name: "digest" number: 4 label: LABEL_OPTIONAL type: TYPE_BYTES }` +
		` field { name: "at" json_name: "at" number: 5 label: LABEL_OPTIONAL type: TYPE_MESSAGE` +
		` type_name: ".google.protobuf.Timestamp" } }`
	got = writeServer(t, `dependency: "google/protobuf/timestamp.proto" `+shapes+service, map[string]privacyv1.Sensitivity{
		"Res.text": content, "Res.id": identifier, "Res.digest": none,
	})
	for _, want := range []string{
		"Text   []sensitive.Text", "At     time.Time",
		"m := &v1.Res{\n\t\tId:     r.Id,\n\t\tCount:  r.Count,\n\t\tDigest: r.Digest,\n\t}",
		"for _, v := range r.Text {\n\t\tm.Text = append(m.Text, sensitive.RevealText(v))\n\t}",
		"if !r.At.IsZero() {\n\t\tm.At = timestamppb.New(r.At)\n\t}\n\treturn m",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("want %q in\n%s", want, got)
		}
	}
}

// A message a request and a reply both hold is one struct, with a converter each way, and says so.
func TestAMessageARequestAndAReplyHoldIsOneStruct(t *testing.T) {
	t.Parallel()
	const api = `message_type { name: "Part" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL` +
		` type: TYPE_STRING } }` +
		` message_type { name: "Req" field { name: "part" json_name: "part" number: 1 label: LABEL_OPTIONAL` +
		` type: TYPE_MESSAGE type_name: ".t.v1.Part" } }` +
		` message_type { name: "Res" field { name: "parts" json_name: "parts" number: 1 label: LABEL_REPEATED` +
		` type: TYPE_MESSAGE type_name: ".t.v1.Part" } }` +
		` service { name: "S" method { name: "Do" input_type: ".t.v1.Req" output_type: ".t.v1.Res" } }`
	got := writeServer(t, api, map[string]privacyv1.Sensitivity{"Part.a": content})
	for want, times := range map[string]int{
		"type Part struct": 1, "func fromPart(": 1, "func toPart(": 1,
		"// Part is t.v1.Part as a handler receives and returns it.": 1,
	} {
		if n := strings.Count(got, want); n != times {
			t.Errorf("%q appears %d times, want %d, in\n%s", want, n, times, got)
		}
	}
}
