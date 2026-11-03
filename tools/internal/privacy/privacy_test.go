package privacy_test

import (
	"testing"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/timestamppb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	fixturev1 "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/internal/privacy"
)

func field(md protoreflect.MessageDescriptor, name string) protoreflect.FieldDescriptor {
	return md.Fields().ByName(protoreflect.Name(name))
}

func TestContent(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	notes := (&fixturev1.Notes{}).ProtoReflect().Descriptor()
	wrapped := (&fixturev1.Wrapped{}).ProtoReflect().Descriptor()
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{field(request, "text"), true},  // CONTENT string
		{field(request, "media"), true}, // CONTENT bytes
		{field(request, "lines"), true}, // repeated CONTENT
		{field((&fixturev1.EchoResponse{}).ProtoReflect().Descriptor(), "printed"), true}, // a string that declares nothing
		{field((&fixturev1.Said{}).ProtoReflect().Descriptor(), "text"), true},            // a oneof member
		{field(notes, "notes"), true},           // a CONTENT map
		{field(notes, "keys"), false},           // an IDENTIFIER map
		{field(notes, "drafts"), true},          // text values that declare nothing
		{field(notes, "counts"), true},          // text keys that declare nothing
		{field(request, "chat_key"), false},     // IDENTIFIER
		{field(request, "digest"), false},       // bytes that declare NONE
		{field(request, "limit"), false},        // a scalar
		{field(request, "part"), false},         // a message: what it holds is Holds'
		{field(wrapped, "label"), false},        // a wrapper that declares NONE
		{field(wrapped, "draft"), true},         // a wrapper that declares nothing
		{field(notes, "keys").MapValue(), true}, // an entry's value declares nothing
	} {
		if got := privacy.Content(tc.fd); got != tc.want {
			t.Errorf("Content(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

// The apps print only what is neither content nor an identifier.
func TestPrintable(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	response := (&fixturev1.EchoResponse{}).ProtoReflect().Descriptor()
	notes := (&fixturev1.Notes{}).ProtoReflect().Descriptor()
	wrapped := (&fixturev1.Wrapped{}).ProtoReflect().Descriptor()
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{field(request, "text"), false},     // CONTENT
		{field(request, "chat_key"), false}, // IDENTIFIER
		{field(notes, "keys"), false},       // an IDENTIFIER map
		{field(response, "printed"), false}, // text that declares nothing
		{field(wrapped, "draft"), false},    // a wrapper that declares nothing
		{field(request, "digest"), true},    // bytes that declare NONE
		{field(wrapped, "label"), true},     // a wrapper that declares NONE
		{field(request, "limit"), true},     // a scalar
		{field(request, "part"), true},      // a message, which prints its own fields
	} {
		if got := privacy.Printable(tc.fd); got != tc.want {
			t.Errorf("Printable(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

// Text is whether a field declares a sensitivity, whatever it declares.
func TestText(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	notes := (&fixturev1.Notes{}).ProtoReflect().Descriptor()
	for _, tc := range []struct {
		fd   protoreflect.FieldDescriptor
		want bool
	}{
		{field(request, "text"), true},                                                  // string
		{field(request, "digest"), true},                                                // bytes, declared NONE
		{field(request, "lines"), true},                                                 // repeated string
		{field(notes, "drafts"), true},                                                  // a map with text values
		{field(notes, "counts"), true},                                                  // a map with text keys
		{field((&fixturev1.Wrapped{}).ProtoReflect().Descriptor(), "label"), true},      // a wrapper
		{field(request, "limit"), false},                                                // a scalar
		{field(request, "kind"), false},                                                 // an enum
		{field(request, "part"), false},                                                 // a message of ours: its own fields declare
		{field(request, "at"), false},                                                   // a timestamp
		{field((&fixturev1.Captions{}).ProtoReflect().Descriptor(), "captions"), false}, // a map of messages of ours
	} {
		if got := privacy.Text(tc.fd); got != tc.want {
			t.Errorf("Text(%s) = %v; want %v", tc.fd.FullName(), got, tc.want)
		}
	}
}

func TestHolds(t *testing.T) {
	t.Parallel()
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
		{(&timestamppb.Timestamp{}).ProtoReflect().Descriptor(), ""},
	} {
		got := protoreflect.FullName("")
		if fd := privacy.Holds(tc.md); fd != nil {
			got = fd.FullName()
		}
		if got != tc.want {
			t.Errorf("Holds(%s) = %q; want %q", tc.md.FullName(), got, tc.want)
		}
	}
}

func TestFind(t *testing.T) {
	t.Parallel()
	identifier := func(fd protoreflect.FieldDescriptor) bool {
		return privacy.Level(fd) == privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER
	}
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	if fd := privacy.Find(request, identifier); fd == nil || fd.FullName() != "fixture.v1.EchoRequest.chat_key" {
		t.Errorf("Find(EchoRequest, identifier) = %v; want chat_key", fd)
	}
	if fd := privacy.Find((&fixturev1.Captions{}).ProtoReflect().Descriptor(), identifier); fd != nil {
		t.Errorf("Find(Captions, identifier) = %s; want none", fd.FullName())
	}
}

// Message is the message a field holds, whatever it is; Held leaves out a carrier, for which the field declares.
func TestHeld(t *testing.T) {
	t.Parallel()
	request := (&fixturev1.EchoRequest{}).ProtoReflect().Descriptor()
	captions := (&fixturev1.Captions{}).ProtoReflect().Descriptor()
	for _, tc := range []struct {
		fd            protoreflect.FieldDescriptor
		message, held protoreflect.FullName
	}{
		{field(request, "part"), "fixture.v1.EchoRequest.Part", "fixture.v1.EchoRequest.Part"},                  // a message
		{field(captions, "next"), "fixture.v1.Captions", "fixture.v1.Captions"},                                 // its own type
		{field(captions, "captions"), "fixture.v1.EchoRequest.Part", "fixture.v1.EchoRequest.Part"},             // a map's values
		{field(request, "at"), "google.protobuf.Timestamp", "google.protobuf.Timestamp"},                        // holds no text
		{field((&fixturev1.Wrapped{}).ProtoReflect().Descriptor(), "label"), "google.protobuf.StringValue", ""}, // a carrier
		{field((&fixturev1.Notes{}).ProtoReflect().Descriptor(), "notes"), "", ""},                              // a map of strings
		{field(request, "text"), "", ""}, // a string
	} {
		name := func(md protoreflect.MessageDescriptor) protoreflect.FullName {
			if md == nil {
				return ""
			}
			return md.FullName()
		}
		if got := name(privacy.Message(tc.fd)); got != tc.message {
			t.Errorf("Message(%s) = %q; want %q", tc.fd.FullName(), got, tc.message)
		}
		if got := name(privacy.Held(tc.fd)); got != tc.held {
			t.Errorf("Held(%s) = %q; want %q", tc.fd.FullName(), got, tc.held)
		}
	}
}
