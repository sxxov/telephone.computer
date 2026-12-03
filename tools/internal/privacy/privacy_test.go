package privacy_test

import (
	"fmt"
	"testing"

	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/timestamppb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/privacy"
)

func findField(md protoreflect.MessageDescriptor, name string) protoreflect.FieldDescriptor {
	return md.Fields().ByName(protoreflect.Name(name))
}

// makeDeclaring returns a message named for level, Level<number>, whose fields declare it: text, then a number. The
// fixture's schema cannot hold a level no build knows (fixture.NewerProtoLevel), since buf builds it with this build's.
func makeDeclaring(t *testing.T, level privacyv1.Sensitivity) protoreflect.MessageDescriptor {
	t.Helper()
	name := fmt.Sprint("Level", int32(level))
	f := fixture.BuildProto(t, "t.v1", `message_type { name: "`+name+`"`+
		` field { name: "text" json_name: "text" number: 1 label: LABEL_OPTIONAL type: TYPE_STRING }`+
		` field { name: "number" json_name: "number" number: 2 label: LABEL_OPTIONAL type: TYPE_UINT32 } }`,
		map[string]privacyv1.Sensitivity{name + ".text": level, name + ".number": level})
	file, err := protodesc.NewFile(f, nil)
	if err != nil {
		t.Fatal(err)
	}
	return file.Messages().Get(0)
}

func TestContent(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	notes := (&fixturev1.Notes{}).ProtoReflect().Descriptor()
	wrapped := (&fixturev1.Wrapped{}).ProtoReflect().Descriptor()
	secret := makeDeclaring(t, privacyv1.Sensitivity_SENSITIVITY_SECRET)
	unknown := makeDeclaring(t, fixture.NewerProtoLevel)
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{findField(secret, "text"), false},                                                    // SECRET: a secret's, not content's
		{findField(unknown, "text"), false},                                                   // a level this build does not know: a secret's too
		{findField(request, "text"), true},                                                    // CONTENT string
		{findField(request, "media"), true},                                                   // CONTENT bytes
		{findField(request, "lines"), true},                                                   // repeated CONTENT
		{findField((&fixturev1.EchoResponse{}).ProtoReflect().Descriptor(), "printed"), true}, // a string that declares nothing
		{findField((&fixturev1.Said{}).ProtoReflect().Descriptor(), "text"), true},            // a oneof member
		{findField(notes, "notes"), true},                                                     // a CONTENT map
		{findField(notes, "keys"), false},                                                     // an IDENTIFIER map
		{findField(notes, "drafts"), true},                                                    // text values that declare nothing
		{findField(notes, "counts"), true},                                                    // text keys that declare nothing
		{findField(request, "chat_key"), false},                                               // IDENTIFIER
		{findField(request, "digest"), false},                                                 // bytes that declare NONE
		{findField(request, "limit"), false},                                                  // a scalar
		{findField(request, "part"), false},                                                   // a message: what it holds is Holds'
		{findField(wrapped, "label"), false},                                                  // a wrapper that declares NONE
		{findField(wrapped, "draft"), true},                                                   // a wrapper that declares nothing
		{findField(notes, "keys").MapValue(), true},                                           // an entry's value declares nothing
	} {
		if got := privacy.IsContent(tc.fd); got != tc.want {
			t.Errorf("IsContent(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

// A secret is what declares SECRET, whatever its kind, or a level this build does not know yet, until a build
// classifies it.
func TestSecret(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	secret := makeDeclaring(t, privacyv1.Sensitivity_SENSITIVITY_SECRET)
	unknown := makeDeclaring(t, fixture.NewerProtoLevel)
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{findField(request, "token"), true},                                                    // SECRET, in the fixture
		{findField(secret, "text"), true},                                                      // SECRET
		{findField(secret, "number"), true},                                                    // SECRET on no text, which check:sensitivity refuses (Shapes)
		{findField(unknown, "text"), true},                                                     // a level this build does not know
		{findField(unknown, "number"), true},                                                   // the same, on no text
		{findField(request, "text"), false},                                                    // CONTENT
		{findField((&fixturev1.EchoResponse{}).ProtoReflect().Descriptor(), "printed"), false}, // text that declares nothing
		{findField(request, "chat_key"), false},                                                // IDENTIFIER
		{findField(request, "digest"), false},                                                  // NONE
		{findField(request, "limit"), false},                                                   // a scalar
	} {
		if got := privacy.IsSecret(tc.fd); got != tc.want {
			t.Errorf("IsSecret(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

// What is withheld is content or a secret, held alike to what may show it.
func TestWithheld(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	unknown := makeDeclaring(t, fixture.NewerProtoLevel)
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{findField(request, "text"), true}, // CONTENT
		{findField((&fixturev1.EchoResponse{}).ProtoReflect().Descriptor(), "printed"), true}, // text that declares nothing
		{findField(request, "token"), true},                                                   // SECRET
		{findField(unknown, "number"), true},                                                  // a level this build does not know
		{findField(request, "chat_key"), false},                                               // IDENTIFIER
		{findField(request, "digest"), false},                                                 // NONE
		{findField(request, "limit"), false},                                                  // a scalar
	} {
		if got := privacy.IsWithheld(tc.fd); got != tc.want {
			t.Errorf("IsWithheld(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

// The apps print only what declares NONE, or holds no text and declares nothing: no other level, a newer one included.
func TestPrintable(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	response := (&fixturev1.EchoResponse{}).ProtoReflect().Descriptor()
	notes := (&fixturev1.Notes{}).ProtoReflect().Descriptor()
	wrapped := (&fixturev1.Wrapped{}).ProtoReflect().Descriptor()
	secret := makeDeclaring(t, privacyv1.Sensitivity_SENSITIVITY_SECRET)
	unknown := makeDeclaring(t, fixture.NewerProtoLevel)
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{findField(request, "text"), false},     // CONTENT
		{findField(request, "chat_key"), false}, // IDENTIFIER
		{findField(notes, "keys"), false},       // an IDENTIFIER map
		{findField(response, "printed"), false}, // text that declares nothing
		{findField(wrapped, "draft"), false},    // a wrapper that declares nothing
		{findField(secret, "text"), false},      // SECRET
		{findField(unknown, "text"), false},     // a level this build does not know
		{findField(unknown, "number"), false},   // the same, on no text
		{findField(request, "digest"), true},    // bytes that declare NONE
		{findField(wrapped, "label"), true},     // a wrapper that declares NONE
		{findField(request, "limit"), true},     // a scalar
		{findField(request, "part"), true},      // a message, which prints its own fields
	} {
		if got := privacy.IsPrintable(tc.fd); got != tc.want {
			t.Errorf("IsPrintable(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

// IsText reports whether a field declares a sensitivity, whatever it declares.
func TestText(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	notes := (&fixturev1.Notes{}).ProtoReflect().Descriptor()
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{findField(request, "text"), true},                                                  // string
		{findField(request, "digest"), true},                                                // bytes, declared NONE
		{findField(request, "lines"), true},                                                 // repeated string
		{findField(notes, "drafts"), true},                                                  // a map with text values
		{findField(notes, "counts"), true},                                                  // a map with text keys
		{findField((&fixturev1.Wrapped{}).ProtoReflect().Descriptor(), "label"), true},      // a wrapper
		{findField(request, "limit"), false},                                                // a scalar
		{findField(request, "kind"), false},                                                 // an enum
		{findField(request, "part"), false},                                                 // a message of ours: its own fields declare
		{findField(request, "at"), false},                                                   // a timestamp
		{findField((&fixturev1.Captions{}).ProtoReflect().Descriptor(), "captions"), false}, // a map of messages of ours
	} {
		if got := privacy.IsText(tc.fd); got != tc.want {
			t.Errorf("IsText(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

func TestHolds(t *testing.T) {
	t.Parallel()
	secret := makeDeclaring(t, privacyv1.Sensitivity_SENSITIVITY_SECRET)
	none := makeDeclaring(t, privacyv1.Sensitivity_SENSITIVITY_NONE)
	for _, tc := range []struct {
		md   protoreflect.MessageDescriptor
		want protoreflect.FullName
	}{
		{(&fixturev1.EchoRequest{}).ProtoReflect().Descriptor(), "fixture.v1.EchoRequest.text"},
		{(&fixturev1.EchoRequest_Part{}).ProtoReflect().Descriptor(), "fixture.v1.EchoRequest.Part.caption"},
		{(&fixturev1.Said{}).ProtoReflect().Descriptor(), "fixture.v1.Said.text"},
		// The identifier map comes first and is not counted through its entry.
		{(&fixturev1.Notes{}).ProtoReflect().Descriptor(), "fixture.v1.Notes.notes"},
		// Through itself, once, then a map's message values.
		{(&fixturev1.Captions{}).ProtoReflect().Descriptor(), "fixture.v1.EchoRequest.Part.caption"},
		// A wrapper is not looked into: the one declared NONE is not content, the one that declares nothing is.
		{(&fixturev1.Wrapped{}).ProtoReflect().Descriptor(), "fixture.v1.Wrapped.draft"},
		{secret, "t.v1.Level4.text"}, // a secret, held as content is
		{none, ""},
		{(&timestamppb.Timestamp{}).ProtoReflect().Descriptor(), ""},
	} {
		got := protoreflect.FullName("")
		if fd := privacy.FindWithheld(tc.md); fd != nil {
			got = fd.FullName()
		}
		if got != tc.want {
			t.Errorf("FindWithheld(%s) = %q; want %q", tc.md.FullName(), got, tc.want)
		}
	}
}

func TestFind(t *testing.T) {
	t.Parallel()
	identifier := func(fd protoreflect.FieldDescriptor) bool {
		return privacy.ReadLevel(fd) == privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER
	}
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	if fd := privacy.Find(request, identifier); fd == nil || fd.FullName() != "fixture.v1.EchoRequest.chat_key" {
		t.Errorf("Find(EchoRequest, identifier) = %v; want chat_key", fd)
	}
	if fd := privacy.Find((&fixturev1.Captions{}).ProtoReflect().Descriptor(), identifier); fd != nil {
		t.Errorf("Find(Captions, identifier) = %s; want none", fd.FullName())
	}
}

// FindMessage returns the message a field holds, whatever it is; FindHeld leaves out a carrier, for which the field
// declares.
func TestHeld(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	captions := (&fixturev1.Captions{}).ProtoReflect().Descriptor()
	for _, tc := range []struct {
		fd            protoreflect.FieldDescriptor
		message, held protoreflect.FullName
	}{
		{findField(request, "part"), "fixture.v1.EchoRequest.Part", "fixture.v1.EchoRequest.Part"},                  // a message
		{findField(captions, "next"), "fixture.v1.Captions", "fixture.v1.Captions"},                                 // its own type
		{findField(captions, "captions"), "fixture.v1.EchoRequest.Part", "fixture.v1.EchoRequest.Part"},             // a map's values
		{findField(request, "at"), privacy.Timestamp, privacy.Timestamp},                                            // holds no text
		{findField((&fixturev1.Wrapped{}).ProtoReflect().Descriptor(), "label"), "google.protobuf.StringValue", ""}, // a carrier
		{findField((&fixturev1.Notes{}).ProtoReflect().Descriptor(), "notes"), "", ""},                              // a map of strings
		{findField(request, "text"), "", ""},                                                                        // a string
	} {
		name := func(md protoreflect.MessageDescriptor) protoreflect.FullName {
			if md == nil {
				return ""
			}
			return md.FullName()
		}
		if got := name(privacy.FindMessage(tc.fd)); got != tc.message {
			t.Errorf("FindMessage(%s) = %q; want %q", tc.fd.FullName(), got, tc.message)
		}
		if got := name(privacy.FindHeld(tc.fd)); got != tc.held {
			t.Errorf("FindHeld(%s) = %q; want %q", tc.fd.FullName(), got, tc.held)
		}
	}
}
