// Package privacy classifies the server API's and the core API's fields by the (privacy.v1.sensitivity) each declares,
// for every tool that keeps content apart: the code generator, which gives content sensitive types, and the analyzers,
// which keep it out of hand-written code. One classification, so the two never disagree.
package privacy

import (
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/timestamppb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
)

// Timestamp is google.protobuf.Timestamp's name: an instant, which holds no text, and the one well-known type the
// generated code gives a type of its own (a time.Time, a Date, an Instant).
var Timestamp = (&timestamppb.Timestamp{}).ProtoReflect().Descriptor().FullName()

// ReadLevel returns the sensitivity fd declares, UNSPECIFIED when it declares none. A map field's is the option on the
// map field itself; the fields of its synthetic entry declare nothing.
func ReadLevel(fd protoreflect.FieldDescriptor) privacyv1.Sensitivity {
	level, _ := proto.GetExtension(fd.Options(), privacyv1.E_Sensitivity).(privacyv1.Sensitivity)
	return level
}

// IsContent reports whether fd is content: it declares CONTENT, whatever its kind, or it holds text (IsText) and
// declares nothing. check:sensitivity fails the second; until it is fixed, it counts as content. A level this build
// does not know is no content: IsSecret holds it.
func IsContent(fd protoreflect.FieldDescriptor) bool {
	switch ReadLevel(fd) {
	case privacyv1.Sensitivity_SENSITIVITY_CONTENT:
		return true
	case privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED:
		return IsText(fd)
	case privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER, privacyv1.Sensitivity_SENSITIVITY_NONE,
		privacyv1.Sensitivity_SENSITIVITY_SECRET:
		return false
	}
	return false // a level this build does not know yet, which IsSecret holds
}

// IsSecret reports whether fd is a secret, a credential: it declares SECRET, whatever its kind, or a level this build
// does not know yet. A newer level gets a secret's handling until a build classifies it: never printed or logged, in
// no URL, held to its size alone, and revealed only where a credential is checked or used, never where content is
// made into a prompt.
func IsSecret(fd protoreflect.FieldDescriptor) bool {
	switch ReadLevel(fd) {
	case privacyv1.Sensitivity_SENSITIVITY_SECRET:
		return true
	case privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED, privacyv1.Sensitivity_SENSITIVITY_CONTENT,
		privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER, privacyv1.Sensitivity_SENSITIVITY_NONE:
		return false
	}
	return true // a level this build does not know yet
}

// IsWithheld reports whether fd is content or a secret: a field whose value no log, print, error or validation rule may
// show, and that only its readers may use.
func IsWithheld(fd protoreflect.FieldDescriptor) bool { return IsContent(fd) || IsSecret(fd) }

// IsPrintable reports whether fd may show where a value is printed or recorded: in the apps' printers, and in a URL,
// which proxy and access logs record. It declares NONE, or holds no text and declares nothing: every other level stays
// out, a level this build does not know among them. An identifier never prints, since one may be reversible: a chat
// key is a hash of the chat.
func IsPrintable(fd protoreflect.FieldDescriptor) bool {
	level := ReadLevel(fd)
	return level == privacyv1.Sensitivity_SENSITIVITY_NONE ||
		level == privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED && !IsText(fd)
}

// IsText reports whether fd holds text, so it declares a sensitivity: a string or bytes field, repeated or not; a map
// whose keys or values hold text; or a field of a type IsCarrier reports.
func IsText(fd protoreflect.FieldDescriptor) bool {
	switch {
	case fd.IsMap():
		return IsText(fd.MapKey()) || IsText(fd.MapValue())
	case fd.Message() != nil:
		return IsCarrier(fd.Message())
	}
	return fd.Kind() == protoreflect.StringKind || fd.Kind() == protoreflect.BytesKind
}

// IsCarrier reports whether md is a well-known type that is, or may hold, strings or bytes. Its own fields declare
// nothing, so the field that holds one declares for it, as a map field does for its entry: Find never looks into one,
// and a tool judges no read of its fields.
func IsCarrier(md protoreflect.MessageDescriptor) bool {
	return carriers[md.FullName()]
}

var carriers = map[protoreflect.FullName]bool{
	"google.protobuf.StringValue": true, "google.protobuf.BytesValue": true, "google.protobuf.Struct": true,
	"google.protobuf.Value": true, "google.protobuf.ListValue": true, "google.protobuf.Any": true,
}

// FindWithheld returns a field that is content or a secret (IsWithheld), of md or of a message md holds, or nil when md
// holds none (Find): a message that no printer, writer or rule may show whole, nor any store or queue keep.
func FindWithheld(md protoreflect.MessageDescriptor) protoreflect.FieldDescriptor {
	return Find(md, IsWithheld)
}

// Find returns the first field, in field order and depth first, that match accepts: one of md's own, or of a message
// md holds through a message field, repeated or not, or through a map's values. A map's synthetic entry and a
// carrier are never looked into: the field that holds one declares for it. A message that holds itself is looked into
// once.
func Find(md protoreflect.MessageDescriptor, match func(protoreflect.FieldDescriptor) bool) protoreflect.FieldDescriptor {
	return findUnseen(md, match, map[protoreflect.FullName]bool{})
}

func findUnseen(md protoreflect.MessageDescriptor, match func(protoreflect.FieldDescriptor) bool,
	seen map[protoreflect.FullName]bool,
) protoreflect.FieldDescriptor {
	if seen[md.FullName()] {
		return nil
	}
	seen[md.FullName()] = true
	fields := md.Fields()
	for i := range fields.Len() {
		fd := fields.Get(i)
		if match(fd) {
			return fd
		}
		held := FindHeld(fd)
		if held == nil {
			continue
		}
		if found := findUnseen(held, match, seen); found != nil {
			return found
		}
	}
	return nil
}

// FindMessage returns the message fd holds: its own type, repeated or not, or a map's values. It is nil when fd holds
// no message.
func FindMessage(fd protoreflect.FieldDescriptor) protoreflect.MessageDescriptor {
	if fd.IsMap() {
		return fd.MapValue().Message()
	}
	return fd.Message()
}

// FindHeld returns the message fd holds (FindMessage) as Find looks into it. It is nil when fd holds no message, or
// holds a carrier, for which fd declares.
func FindHeld(fd protoreflect.FieldDescriptor) protoreflect.MessageDescriptor {
	held := FindMessage(fd)
	if held == nil || IsCarrier(held) {
		return nil
	}
	return held
}
