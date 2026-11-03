// Package privacy classifies the server API's fields by the (privacy.v1.sensitivity) each declares, for every tool that
// keeps content apart: the code generator, which gives content sensitive types, and the analyzers, which keep it out of
// hand-written code. One classification, so the two never disagree.
package privacy

import (
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
)

// Level is the sensitivity fd declares, UNSPECIFIED when it declares none. A map field's is the option on the map field
// itself; the fields of its synthetic entry declare nothing.
func Level(fd protoreflect.FieldDescriptor) privacyv1.Sensitivity {
	level, _ := proto.GetExtension(fd.Options(), privacyv1.E_Sensitivity).(privacyv1.Sensitivity)
	return level
}

// Content reports whether fd is content: it declares CONTENT, whatever its kind, or it holds text, a string or bytes
// field or a map with string or bytes keys or values, and declares nothing. check:sensitivity fails the second; until
// it is fixed, it counts as content.
func Content(fd protoreflect.FieldDescriptor) bool {
	switch Level(fd) {
	case privacyv1.Sensitivity_SENSITIVITY_CONTENT:
		return true
	case privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED:
		return text(fd) || fd.IsMap() && (text(fd.MapKey()) || text(fd.MapValue()))
	case privacyv1.Sensitivity_SENSITIVITY_IDENTIFIER, privacyv1.Sensitivity_SENSITIVITY_NONE:
		return false
	}
	return true // a level this build does not know yet
}

// text says whether fd is a string or bytes field.
func text(fd protoreflect.FieldDescriptor) bool {
	return fd.Kind() == protoreflect.StringKind || fd.Kind() == protoreflect.BytesKind
}

// Holds returns a field that is content, of md or of a message md holds, or nil when md holds none (Find).
func Holds(md protoreflect.MessageDescriptor) protoreflect.FieldDescriptor {
	return Find(md, Content)
}

// Find returns the first field, in field order and depth first, that match accepts: one of md's own, or of a message
// md holds through a message field, repeated or not, or through a map's values. A map's synthetic entry is never
// looked into. A message that holds itself is looked into once.
func Find(md protoreflect.MessageDescriptor, match func(protoreflect.FieldDescriptor) bool) protoreflect.FieldDescriptor {
	return find(md, match, map[protoreflect.FullName]bool{})
}

func find(md protoreflect.MessageDescriptor, match func(protoreflect.FieldDescriptor) bool,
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
		held := fd.Message()
		if fd.IsMap() {
			held = fd.MapValue().Message()
		}
		if held == nil {
			continue
		}
		if found := find(held, match, seen); found != nil {
			return found
		}
	}
	return nil
}
