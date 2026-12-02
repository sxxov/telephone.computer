package deferred

import (
	"strings"
	"testing"
	"unicode"

	"google.golang.org/protobuf/reflect/protoreflect"

	serverv1 "telephone.computer/server/gen/server/v1"
)

// findPayloadName returns the name of the payload message a kind names: the kind's name without its enum's prefix (the
// enum's name in UPPER_SNAKE, as tools/cmd/codegen's caseName drops it), in the message's case, as
// DEFERRED_KIND_DOORBELL names Doorbell.
func findPayloadName(kind protoreflect.EnumValueDescriptor) protoreflect.Name {
	var prefix strings.Builder
	for i, r := range string(kind.Parent().Name()) {
		if i > 0 && unicode.IsUpper(r) {
			prefix.WriteByte('_')
		}
		prefix.WriteRune(unicode.ToUpper(r))
	}
	prefix.WriteByte('_')
	var name strings.Builder
	for word := range strings.SplitSeq(strings.TrimPrefix(string(kind.Name()), prefix.String()), "_") {
		name.WriteString(word[:1] + strings.ToLower(word[1:]))
	}
	return protoreflect.Name(name.String())
}

// Each kind of work has its payload message beside it in schema/server/v1/deferred.proto, named as the kind is, and
// each message there is a kind's payload: a handler decodes its row's payload as that message alone, and no message
// waits for a kind that would run it.
func TestEveryKindHasItsPayloadMessageAndEveryMessageAKind(t *testing.T) {
	t.Parallel()
	enum := serverv1.DeferredKind_DEFERRED_KIND_UNSPECIFIED.Descriptor()
	file := enum.ParentFile()
	payloads := map[protoreflect.Name]bool{}
	for i := range enum.Values().Len() {
		kind := enum.Values().Get(i)
		if kind.Number() == 0 {
			continue
		}
		name := findPayloadName(kind)
		payloads[name] = true
		if file.Messages().ByName(name) == nil {
			t.Errorf("%s names no payload: add message %s to %s", kind.Name(), name, file.Path())
		}
	}
	for i := range file.Messages().Len() {
		if name := file.Messages().Get(i).Name(); !payloads[name] {
			t.Errorf("message %s is no kind's payload: add its DEFERRED_KIND_ value to %s, or remove it", name,
				enum.Name())
		}
	}
}
