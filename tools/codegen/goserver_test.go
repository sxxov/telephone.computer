package main

import (
	"fmt"
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
)

// The end-to-end behaviour of go-server's output is tested in tools/codegen/fixture; these are the types it gives each
// request field. check:sensitivity, not the plugin, fails a string or bytes field that declares nothing.
func TestServerRequestFieldsTakeTheTypeTheirSensitivityGives(t *testing.T) {
	t.Parallel()
	const api = `message_type { name: "Req" field { name: "a" json_name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_%s } }` +
		` service { name: "S" method { name: "Do" input_type: ".t.v1.Req" output_type: ".t.v1.Req" } }`
	// level sets field a's (privacy.v1.sensitivity); UNSPECIFIED leaves it unset.
	level := func(s privacyv1.Sensitivity) func(*descriptorpb.FileDescriptorProto) {
		return func(f *descriptorpb.FileDescriptorProto) {
			if s != privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED {
				o := &descriptorpb.FieldOptions{}
				proto.SetExtension(o, privacyv1.E_Sensitivity, s)
				f.MessageType[0].Field[0].Options = o
			}
		}
	}
	const (
		unset      = privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED
		content    = privacyv1.Sensitivity_SENSITIVITY_CONTENT
		identifier = privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER
		none       = privacyv1.Sensitivity_SENSITIVITY_NONE
	)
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
		{"BYTES", none, "A []byte"},
		{"UINT32", unset, "A uint32"},
	} {
		gen := pluginOf(t, "t.v1", fmt.Sprintf(api, tc.kind), level(tc.level))
		got := ""
		if err := goServer(gen, generated(gen), "x/gen"); err != nil {
			got = err.Error()
		}
		for _, f := range gen.Response().GetFile() {
			got += f.GetContent()
		}
		if !strings.Contains(got, tc.want) {
			t.Errorf("%s at %s: want %q in\n%s", tc.kind, tc.level, tc.want, got)
		}
	}
	gen := pluginOf(t, "t.v1", fmt.Sprintf(api, "UINT32"), nil)
	if err := goServer(gen, generated(gen), ""); err == nil {
		t.Error("go-server ran without go_package_prefix")
	}
}
