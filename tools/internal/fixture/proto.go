package fixture

import (
	"testing"

	"google.golang.org/protobuf/encoding/prototext"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
)

// NewerProtoLevel is a sensitivity no build knows, as a newer schema could declare. buf builds a schema with this
// build's levels, so only a file BuildProto builds can hold one.
const NewerProtoLevel = privacyv1.Sensitivity(99)

// BuildProto returns a schema file for a test: t/v1/t.proto of package pkg, in proto3 with Go package t/v1, whose
// messages and services body gives in protobuf's text format. Each field levels names, as Message.field, declares that
// (privacy.v1.sensitivity); UNSPECIFIED declares none. It fails the test on text that does not parse, and on a name no
// top-level message's field has.
func BuildProto(t testing.TB, pkg, body string, levels map[string]privacyv1.Sensitivity) *descriptorpb.FileDescriptorProto {
	t.Helper()
	f := &descriptorpb.FileDescriptorProto{}
	text := `name: "t/v1/t.proto" package: "` + pkg + `" syntax: "proto3" options { go_package: "t/v1" } ` + body
	if err := prototext.Unmarshal([]byte(text), f); err != nil {
		t.Fatal(err)
	}
	fields := map[string]*descriptorpb.FieldDescriptorProto{}
	for _, m := range f.GetMessageType() {
		for _, fd := range m.GetField() {
			fields[m.GetName()+"."+fd.GetName()] = fd
		}
	}
	for name, level := range levels {
		fd, ok := fields[name]
		if !ok {
			t.Fatalf("no message of %s has the field %s", pkg, name)
		}
		if level != privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED {
			if fd.Options == nil {
				fd.Options = &descriptorpb.FieldOptions{}
			}
			proto.SetExtension(fd.Options, privacyv1.E_Sensitivity, level)
		}
	}
	return f
}
