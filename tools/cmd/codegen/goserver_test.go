package main

import (
	"fmt"
	"strings"
	"testing"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/fixture"
)

const (
	unset      = privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED
	content    = privacyv1.Sensitivity_SENSITIVITY_CONTENT
	identifier = privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER
	none       = privacyv1.Sensitivity_SENSITIVITY_NONE
	secret     = privacyv1.Sensitivity_SENSITIVITY_SECRET
	// newer is a level no build knows yet, which gets a secret's type.
	newer = fixture.NewerProtoLevel
)

// The end-to-end behaviour of go-server's output is tested in tools/cmd/codegen/fixture; these are the types it gives
// each request field. check:sensitivity, not the plugin, fails a string or bytes field that declares nothing, and
// content or a secret of any other kind (Shapes), for which the plugin has no type. A secret in bytes has none yet.
func TestServerRequestFieldsTakeTheTypeTheirSensitivityGives(t *testing.T) {
	t.Parallel()
	const api = `message_type { name: "Req" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_%s } }` +
		` message_type { name: "Res" } service { name: "S" method { name: "Do" input_type: ".t.v1.Req" output_type: ".t.v1.Res" } }`
	for _, tc := range []struct {
		kind  string
		level privacyv1.Sensitivity
		want  string
	}{
		{"STRING", unset, "A sensitive.Text"},
		{"BYTES", unset, "A sensitive.Media"},
		{"STRING", content, "A sensitive.Text"},
		{"BYTES", content, "A sensitive.Media"},
		{"STRING", identifier, "A string"},
		{"STRING", secret, "A sensitive.Secret"},
		{"STRING", newer, "A sensitive.Secret"},
		{"BYTES", secret, "t.v1.Req.a: a secret in bytes is not supported in a server request yet"},
		{"BYTES", none, "A []byte"},
		{"UINT32", unset, "A uint32"},
		{"UINT32", content, "t.v1.Req.a: a shape check:sensitivity refuses"},
		{"UINT32", secret, "t.v1.Req.a: a shape check:sensitivity refuses"},
	} {
		gen := buildPlugin(t, fixture.BuildProto(t, "t.v1", fmt.Sprintf(api, tc.kind), map[string]privacyv1.Sensitivity{"Req.a": tc.level}))
		got := ""
		if err := writeGoserver(gen, listGenerated(gen), "x/gen"); err != nil {
			got = err.Error()
		}
		for _, f := range gen.Response().GetFile() {
			got += f.GetContent()
		}
		if !strings.Contains(got, tc.want) {
			t.Errorf("%s at %s: want %q in\n%s", tc.kind, tc.level, tc.want, got)
		}
	}
	// An optional message's oneof is protobuf's synthetic one, so the request is refused for what it is.
	optional := newPlugin(t, `message_type { name: "Req" `+formatOptionalMessage("a", 1, 0)+` oneof_decl { name: "_a" } }`+
		` message_type { name: "N" } service { name: "S" method { name: "Do" input_type: ".t.v1.Req"`+
		` output_type: ".t.v1.N" } }`)
	if err := writeGoserver(optional, listGenerated(optional), "x/gen"); err == nil ||
		!strings.Contains(err.Error(), "optional are not supported in a server request yet") {
		t.Errorf("got %v for an optional message in a server request, want the optional rule", err)
	}
	gen := newPlugin(t, fmt.Sprintf(api, "UINT32"))
	if err := writeGoserver(gen, listGenerated(gen), ""); err == nil {
		t.Error("go-server ran without go_package_prefix")
	}
}

// Connect serves a method with no side effects over GET too, with its request in the URL, which proxies and access logs
// record. go-server refuses one whose request holds content, a secret or an identifier of any kind, in its own fields
// or in any message it holds.
func TestAMethodWithNoSideEffectsTakesNoContentOrIdentifier(t *testing.T) {
	t.Parallel()
	const (
		own    = `message_type { name: "Req" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_%s } }`
		nested = `message_type { name: "Inner" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_%s } }` +
			` message_type { name: "Req" field { name: "inner" json_name: "inner" number: 1 label: LABEL_REPEATED` +
			` type: TYPE_MESSAGE type_name: ".t.v1.Inner" } }`
		itself = `message_type { name: "Req" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_%s }` +
			` field { name: "self" json_name: "self" number: 2 label: LABEL_OPTIONAL type: TYPE_MESSAGE` +
			` type_name: ".t.v1.Req" } }`
		service = ` message_type { name: "Res" } service { name: "S" method { name: "Get" input_type: ".t.v1.Req"` +
			` output_type: ".t.v1.Res" options { idempotency_level: %s } } }`
		refusal = "t.v1.S.Get: its request holds content, a secret or an identifier, so it may not be NO_SIDE_EFFECTS"
	)
	// The field each request's level declares.
	declares := map[string]string{own: "Req.a", nested: "Inner.a", itself: "Req.a"}
	for _, tc := range []struct {
		name, request, kind string
		level               privacyv1.Sensitivity
		idempotency         string
		refused             bool
	}{
		{"content of its own", own, "STRING", unset, "NO_SIDE_EFFECTS", true},
		{"content in a message it holds", nested, "BYTES", content, "NO_SIDE_EFFECTS", true},
		{"an identifier in a message it holds", nested, "STRING", identifier, "NO_SIDE_EFFECTS", true},
		{"an integer identifier", own, "UINT64", identifier, "NO_SIDE_EFFECTS", true},
		{"a secret in a message it holds", nested, "STRING", secret, "NO_SIDE_EFFECTS", true},
		{"a level no build knows", own, "UINT32", newer, "NO_SIDE_EFFECTS", true},
		{"text that declares none", nested, "STRING", none, "NO_SIDE_EFFECTS", false},
		{"no text, in a message that holds itself", itself, "UINT32", unset, "NO_SIDE_EFFECTS", false},
		{"content, in a method served over POST only", own, "STRING", content, "IDEMPOTENT", false},
	} {
		gen := buildPlugin(t, fixture.BuildProto(t, "t.v1", fmt.Sprintf(tc.request+service, tc.kind, tc.idempotency),
			map[string]privacyv1.Sensitivity{declares[tc.request]: tc.level}))
		err := writeGoserver(gen, listGenerated(gen), "x/gen")
		switch {
		case tc.refused && (err == nil || !strings.HasPrefix(err.Error(), refusal)):
			t.Errorf("%s: got %v, want it refused as NO_SIDE_EFFECTS", tc.name, err)
		case !tc.refused && err != nil:
			t.Errorf("%s: %v", tc.name, err)
		}
	}
}
