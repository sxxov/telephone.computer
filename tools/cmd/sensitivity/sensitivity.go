package main

import (
	"cmp"
	"fmt"
	"io"
	"slices"
	"strings"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/privacy"
)

// option is the field option every text or bytes field declares.
var option = privacyv1.E_Sensitivity.TypeDescriptor().FullName()

// reportSchema checks the files under prefixes, the shapes of those under shapesPrefix, and that those under
// queuedPrefix hold no content or secret (ListQueued), and says what it found.
func reportSchema(set *descriptorpb.FileDescriptorSet, prefixes []string, shapesPrefix, queuedPrefix string, verbose bool,
	stdout io.Writer,
) error {
	fields, err := Check(set, prefixes...)
	if err != nil {
		return err
	}
	reaches, err := FindReaching(set, prefixes...)
	if err != nil {
		return err
	}
	shapes, err := ListShapes(set, shapesPrefix)
	if err != nil {
		return err
	}
	var missing []string
	for _, field := range fields {
		if verbose {
			_, _ = fmt.Fprintf(stdout, "%s %s: %s\n", field.File, field.Name, cmp.Or(field.Level, "none declared"))
		}
		if field.Level == "" {
			missing = append(missing, fmt.Sprintf("%s: %s (%s) declares no %s", field.File, field.Name, field.Kind, option))
		}
		for _, rule := range field.Rules {
			missing = append(missing, fmt.Sprintf("%s: %s is %s, so it may bound only its size, but declares %s",
				field.File, field.Name, describeWithheld(field.Secret), rule))
		}
		if field.Keyed {
			missing = append(missing, fmt.Sprintf("%s: %s is %s keyed by text with message values, so a violation "+
				"inside a value would name its key", field.File, field.Name, describeWithheld(field.Secret)))
		}
	}
	queued, err := ListQueued(set, queuedPrefix)
	if err != nil {
		return err
	}
	for _, q := range queued {
		missing = append(missing, fmt.Sprintf("%s: %s holds %s (%s): the server's queue and rows hold neither content, "+
			"a secret nor a value of any shape (C21)", q.File, q.Name, q.Field, q.Why))
	}
	for _, r := range reaches {
		missing = append(missing, fmt.Sprintf("%s: %s declares %s, which can read %s %s", r.File, r.Name,
			r.Rule, describeWithheld(r.Secret), r.Withheld))
	}
	for _, shape := range shapes {
		missing = append(missing, fmt.Sprintf("%s: %s %s", shape.File, shape.Name, shape.Why))
	}
	if len(missing) > 0 {
		return fmt.Errorf("%d fields without a sensitivity, rules or shapes that can echo content or a secret, or "+
			"content or secrets the server would queue:\n%s", len(missing), strings.Join(missing, "\n"))
	}
	_, _ = fmt.Fprintf(stdout, "sensitivity: %d fields in %s, each declares one\n", len(fields),
		strings.Join(prefixes, " and "))
	return nil
}

// Field is one field that holds text.
type Field struct {
	File, Name, Kind string
	// Level is the enum value the field declares, such as SENSITIVITY_CONTENT, or empty when it declares none.
	Level string
	// Secret is a secret (privacy.IsSecret), held to content's rules.
	Secret bool
	// Rules are the protovalidate rules a field that is content or a secret (privacy.IsWithheld) declares beyond its
	// size, which it may not.
	Rules []string
	// Keyed is such a map whose keys are text and whose values are messages, a shape it may not take: protovalidate
	// checks each value, and names a violation inside one by its key (field["<key>"]), in a path that reaches the
	// client.
	Keyed bool
}

// describeWithheld names what a withheld field is, as the report says it.
func describeWithheld(secret bool) string {
	if secret {
		return "a secret"
	}
	return "content"
}

// sizeRules are the protovalidate rules a content field may declare, by the rules message that holds them: bounds on
// a length or a count, whose violations name the bound and the field, never the value. A map's keys and values take
// none, because a violation's field path names the key. A predefined rule, an extension of these messages, is never
// one of them.
var sizeRules = map[protoreflect.FullName]map[protoreflect.Name]bool{
	"buf.validate.FieldRules": {"required": true, "ignore": true, "string": true, "bytes": true, "repeated": true,
		"map": true},
	"buf.validate.StringRules": {"len": true, "min_len": true, "max_len": true, "len_bytes": true, "min_bytes": true,
		"max_bytes": true},
	"buf.validate.BytesRules":    {"len": true, "min_len": true, "max_len": true},
	"buf.validate.RepeatedRules": {"min_items": true, "max_items": true, "items": true},
	"buf.validate.MapRules":      {"min_pairs": true, "max_pairs": true},
}

// findContentRules returns, by path, each rule set in rules that sizeRules does not allow.
func findContentRules(rules protoreflect.Message, path string) []string {
	found := findUnknown(rules, path)
	rules.Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		name := path + "." + string(fd.Name())
		switch {
		case fd.IsExtension() || !sizeRules[rules.Descriptor().FullName()][fd.Name()]:
			found = append(found, name)
		case fd.Message() != nil && !fd.IsList():
			found = append(found, findContentRules(v.Message(), name)...)
		}
		return true
	})
	return found
}

// findUnknown returns path, as a rule, when rules holds fields this build cannot read: a rule from a protovalidate
// newer than tools/go.mod's, or a predefined rule whose extension it does not link. Either could test content, so the
// check refuses it.
func findUnknown(rules protoreflect.Message, path string) []string {
	if len(rules.GetUnknown()) == 0 {
		return nil
	}
	return []string{path + ".<unknown fields>"}
}

// findMessageRules returns the rules of md that can read any of its fields: its CEL rules, and any it cannot read.
func findMessageRules(md protoreflect.MessageDescriptor) []string {
	rules := proto.GetExtension(md.Options(), validate.E_Message).(*validate.MessageRules)
	found := findUnknown(rules.ProtoReflect(), "(buf.validate.message)")
	if len(rules.GetCel()) > 0 || len(rules.GetCelExpression()) > 0 {
		found = append(found, "(buf.validate.message).cel")
	}
	return found
}

// isKeyed reports whether fd is a map whose keys are text and whose values are messages (Field.Keyed).
func isKeyed(fd protoreflect.FieldDescriptor) bool {
	return fd.IsMap() && fd.MapKey().Kind() == protoreflect.StringKind && fd.MapValue().Message() != nil
}

// Check returns every field of the files under any of prefixes that holds text, in the set's order, with what each
// declares.
func Check(set *descriptorpb.FileDescriptorSet, prefixes ...string) ([]Field, error) {
	var fields []Field
	err := visitSetMessages(set, prefixes, func(file string, message protoreflect.MessageDescriptor) {
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			if !privacy.IsText(fd) {
				continue
			}
			field := Field{File: file, Name: string(fd.FullName()), Kind: describeKind(fd)}
			if level := privacy.ReadLevel(fd); level != privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED {
				field.Level = level.String()
			}
			if privacy.IsWithheld(fd) {
				field.Secret = privacy.IsSecret(fd)
				rules := proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
				// A message rule can read every field of its message, this one among them.
				field.Rules = append(findContentRules(rules.ProtoReflect(), "(buf.validate.field)"), findMessageRules(message)...)
				slices.Sort(field.Rules) // Range's order is undefined
				field.Keyed = isKeyed(fd)
			}
			fields = append(fields, field)
		}
	})
	return fields, err
}

// visitSetMessages calls fn with each message of the set's files under any of prefixes, in the set's order, each after
// the messages it nests. A map's synthetic entry is no message of the schema's: its map field speaks for it.
func visitSetMessages(set *descriptorpb.FileDescriptorSet, prefixes []string,
	fn func(file string, message protoreflect.MessageDescriptor),
) error {
	files, err := protodesc.NewFiles(set)
	if err != nil {
		return err
	}
	for _, path := range set.GetFile() {
		if !slices.ContainsFunc(prefixes, func(prefix string) bool { return strings.HasPrefix(path.GetName(), prefix) }) {
			continue
		}
		file, err := files.FindFileByPath(path.GetName())
		if err != nil {
			return err
		}
		visitMessages(file.Path(), file.Messages(), fn)
	}
	return nil
}

func visitMessages(file string, messages protoreflect.MessageDescriptors,
	fn func(file string, message protoreflect.MessageDescriptor),
) {
	for i := range messages.Len() {
		message := messages.Get(i)
		if message.IsMapEntry() {
			continue
		}
		visitMessages(file, message.Messages(), fn)
		fn(file, message)
	}
}

// describeKind names what a field that holds text holds: string, bytes, map, or the well-known type.
func describeKind(fd protoreflect.FieldDescriptor) string {
	switch {
	case fd.IsMap():
		return "map"
	case fd.Message() != nil:
		return string(fd.Message().FullName())
	}
	return fd.Kind().String()
}

// Reach is a rule that can read content or a secret held in another message: a message's CEL rule, whose message holds
// a message-typed field that reaches one, or a CEL or predefined rule on a message-typed field whose type reaches it. A
// rule on the field itself, or a message rule beside it, is a Field's.
type Reach struct {
	File string
	// Name is the message or field that declares the rule.
	Name string
	// Rule is the rule's path, such as (buf.validate.field).repeated.items.cel.
	Rule string
	// Withheld is the first field the rule can read that is content or a secret (privacy.FindWithheld), by its full
	// name.
	Withheld string
	// Secret is whether that field is a secret.
	Secret bool
}

// FindReaching returns each rule in the files under any of prefixes that can read content or a secret held in another
// message.
func FindReaching(set *descriptorpb.FileDescriptorSet, prefixes ...string) ([]Reach, error) {
	var reaches []Reach
	err := visitSetMessages(set, prefixes, func(file string, message protoreflect.MessageDescriptor) {
		unreported := findMessageRules(message) // one report per message rule, at the first withheld field it reaches
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			held := privacy.FindHeld(fd)
			if held == nil {
				continue
			}
			found := privacy.FindWithheld(held)
			if found == nil {
				continue
			}
			name, secret := string(found.FullName()), privacy.IsSecret(found)
			for _, rule := range unreported {
				reaches = append(reaches, Reach{file, string(message.FullName()), rule, name, secret})
			}
			unreported = nil
			rules := proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
			for _, rule := range findCELRules(rules.ProtoReflect(), "(buf.validate.field)") {
				reaches = append(reaches, Reach{file, string(fd.FullName()), rule, name, secret})
			}
		}
	})
	return reaches, err
}

// findCELRules returns, by path, each CEL rule set in rules, each predefined rule (an extension), which is CEL too, and
// any rules it cannot read (findUnknown).
func findCELRules(rules protoreflect.Message, path string) []string {
	found := findUnknown(rules, path)
	rules.Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		name := path + "." + string(fd.Name())
		switch {
		case fd.IsExtension() || fd.Name() == "cel" || fd.Name() == "cel_expression":
			found = append(found, name)
		case fd.Message() != nil && !fd.IsList() && !fd.IsMap():
			found = append(found, findCELRules(v.Message(), name)...)
		}
		return true
	})
	slices.Sort(found) // Range's order is undefined
	return found
}
