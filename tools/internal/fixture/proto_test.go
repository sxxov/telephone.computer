package fixture_test

import (
	"testing"

	"google.golang.org/protobuf/proto"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/fixture"
)

// BuildProto parses a test's schema file under its fixed name and package, and declares each named field's level: one
// no build knows included, and none for UNSPECIFIED or a field it does not name.
func TestProto(t *testing.T) {
	t.Parallel()
	f := fixture.BuildProto(t, "t.v1", `message_type { name: "M"`+
		` field { name: "a" number: 1 label: LABEL_OPTIONAL type: TYPE_STRING }`+
		` field { name: "b" number: 2 label: LABEL_OPTIONAL type: TYPE_STRING }`+
		` field { name: "c" number: 3 label: LABEL_OPTIONAL type: TYPE_STRING } }`,
		map[string]privacyv1.Sensitivity{"M.a": fixture.NewerProtoLevel, "M.b": privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED})
	if f.GetName() != "t/v1/t.proto" || f.GetPackage() != "t.v1" || f.GetOptions().GetGoPackage() != "t/v1" {
		t.Errorf("the file is %s in %s, Go package %s; want t/v1/t.proto in t.v1, Go package t/v1", f.GetName(),
			f.GetPackage(), f.GetOptions().GetGoPackage())
	}
	fields := f.GetMessageType()[0].GetField()
	if got := proto.GetExtension(fields[0].GetOptions(), privacyv1.E_Sensitivity); got != fixture.NewerProtoLevel {
		t.Errorf("M.a declares %v, want %v", got, fixture.NewerProtoLevel)
	}
	for _, fd := range fields[1:] {
		if fd.GetOptions() != nil {
			t.Errorf("M.%s declares %v, want nothing", fd.GetName(), fd.GetOptions())
		}
	}
}
