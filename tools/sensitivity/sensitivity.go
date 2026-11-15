// Command sensitivity fails when a field of the server API, the core API, the route table or the server's own types
// that holds text does not declare how sensitive it is. It builds the repository's buf workspace into descriptors, and
// checks every field in the api/, core/, routes/ and server/ files that holds text, as tools/internal/privacy decides
// it (privacy.Text): a string or bytes field, repeated or not; a map with a string or bytes key or value; and the
// well-known types that wrap or hold strings. An unset option, or its zero (SENSITIVITY_UNSPECIFIED), fails.
//
// It also fails any field of the server's own types (the -queued files) that is content or a secret, whatever its
// rules: those types are what control.db's queue and rows hold, such as a deferred row's payload, which never hold
// raw content (C21) or a credential.
//
// It also fails a field that is content or a secret (privacy.Withheld) whose protovalidate rules do more than bound its
// size. The server's interceptor runs every rule on every request, and a violation travels back to the client and into
// the error it returns: a rule that tests the value (a pattern, a prefix, a list, a CEL expression) can echo it, and its
// verdict says something about it, as a pattern's does of a credential. Size bounds name only the bound. For the same
// reason it fails a CEL or predefined rule that can read content or a secret held in another message: a message's rule
// whose fields hold such a message, however deep, or a rule on a message-typed field (itself, a repeated item or a map
// value) whose type holds one. A rules message holding fields this build cannot read fails closed, and so does such a
// map keyed by text whose values are messages, since a violation inside a value is named by its key.
//
// It also fails two shapes in the server API, whatever a field declares (Shapes, over the -shapes files). A field that
// declares SENSITIVITY_CONTENT or SENSITIVITY_SECRET (or a level this build does not know) but holds no text, such as
// a number, a timestamp or a message of ours, whose own fields declare for themselves: the generator and the analyzers
// act on what a field declares, so a declaration that cannot be true is refused rather than trusted. And a field that
// holds a message from outside those files other than a
// Timestamp, which fails closed: Any, Struct, Value and ListValue hold values no declaration on the field can describe,
// the server API spells an optional scalar as proto3's optional field, never as a wrapper message, and any other type
// waits for a reason to admit it.
//
//	sensitivity [-dry-run] [-verbose] [-yes] [-prefix api/,core/,routes/,server/] [-shapes api/] [-queued server/]
package main

import (
	"cmp"
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/privacy"
)

// option is the field option every text or bytes field declares.
var option = privacyv1.E_Sensitivity.TypeDescriptor().FullName()

func main() {
	dryRun := flag.Bool("dry-run", false, "print the buf command and the files checked, and run nothing")
	verbose := flag.Bool("verbose", false, "print every checked field and its sensitivity")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	prefix := flag.String("prefix", "api/,core/,routes/,server/",
		"check the schema files whose path starts with any of these")
	shapes := flag.String("shapes", "api/", "check the shapes of the schema files whose path starts with this: the "+
		"server API's, whose generated server package has no type for a shape Shapes refuses")
	queued := flag.String("queued", "server/", "refuse content and secrets in the checked schema files whose path "+
		"starts with this: the server's own types, which its queue and rows hold")
	flag.Parse()
	prefixes := strings.Split(*prefix, ",")
	if *dryRun {
		fmt.Printf("buf build -o - (from the repository root); check %s*.proto for the %s option\n",
			strings.Join(prefixes, "*.proto and "), option)
		return
	}
	set, err := build(".")
	if err == nil {
		err = report(set, prefixes, *shapes, *queued, *verbose, os.Stdout)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "sensitivity:", err)
		os.Exit(1)
	}
}

// build returns the schema buf builds in dir, its options decoded through the extensions this binary links.
func build(dir string) (*descriptorpb.FileDescriptorSet, error) {
	out, err := command.Output(context.Background(), command.Spec{Dir: dir}, "buf", "build", "-o", "-")
	if err != nil {
		return nil, err
	}
	set := new(descriptorpb.FileDescriptorSet)
	return set, proto.Unmarshal(out, set)
}

// report checks the files under prefixes, the shapes of those under shapesPrefix, and that those under queuedPrefix
// hold no content or secret (Queued), and says what it found.
func report(set *descriptorpb.FileDescriptorSet, prefixes []string, shapesPrefix, queuedPrefix string, verbose bool,
	stdout io.Writer,
) error {
	fields, err := Check(set, prefixes...)
	if err != nil {
		return err
	}
	reaches, err := Reaching(set, prefixes...)
	if err != nil {
		return err
	}
	shapes, err := Shapes(set, shapesPrefix)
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
				field.File, field.Name, withheld(field.Secret), rule))
		}
		if field.Keyed {
			missing = append(missing, fmt.Sprintf("%s: %s is %s keyed by text with message values, so a violation "+
				"inside a value would name its key", field.File, field.Name, withheld(field.Secret)))
		}
	}
	for _, field := range Queued(fields, queuedPrefix) {
		missing = append(missing, fmt.Sprintf("%s: %s is %s, which the server's queue and rows never hold (C21)",
			field.File, field.Name, withheld(field.Secret)))
	}
	for _, r := range reaches {
		missing = append(missing, fmt.Sprintf("%s: %s declares %s, which can read %s %s", r.File, r.Name,
			r.Rule, withheld(r.Secret), r.Withheld))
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
	// Withheld is content or a secret (privacy.Withheld), as a field that declares nothing is too.
	Withheld bool
	// Secret is a secret (privacy.Secret), held to content's rules.
	Secret bool
	// Rules are the protovalidate rules a field that is content or a secret (privacy.Withheld) declares beyond its size,
	// which it may not.
	Rules []string
	// Keyed is such a map whose keys are text and whose values are messages, a shape it may not take: protovalidate
	// checks each value, and names a violation inside one by its key (field["<key>"]), in a path that reaches the
	// client.
	Keyed bool
}

// Queued returns the fields under prefix that declare content or a secret, or a level this build does not know: the
// server's own types, which its queue and rows hold, take neither (C21). A field that declares nothing is reported as
// that already. An empty prefix names no file.
func Queued(fields []Field, prefix string) []Field {
	var found []Field
	for _, field := range fields {
		if prefix != "" && strings.HasPrefix(field.File, prefix) && field.Withheld && field.Level != "" {
			found = append(found, field)
		}
	}
	return found
}

// withheld names what a withheld field is, as the report says it.
func withheld(secret bool) string {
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

// contentRules returns, by path, each rule set in rules that sizeRules does not allow.
func contentRules(rules protoreflect.Message, path string) []string {
	found := unknown(rules, path)
	rules.Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		name := path + "." + string(fd.Name())
		switch {
		case fd.IsExtension() || !sizeRules[rules.Descriptor().FullName()][fd.Name()]:
			found = append(found, name)
		case fd.Message() != nil && !fd.IsList():
			found = append(found, contentRules(v.Message(), name)...)
		}
		return true
	})
	return found
}

// unknown returns path, as a rule, when rules holds fields this build cannot read: a rule from a protovalidate newer
// than tools/go.mod's, or a predefined rule whose extension it does not link. Either could test content, so the check
// refuses it.
func unknown(rules protoreflect.Message, path string) []string {
	if len(rules.GetUnknown()) == 0 {
		return nil
	}
	return []string{path + ".<unknown fields>"}
}

// messageRules returns the rules of md that can read any of its fields: its CEL rules, and any it cannot read.
func messageRules(md protoreflect.MessageDescriptor) []string {
	rules := proto.GetExtension(md.Options(), validate.E_Message).(*validate.MessageRules)
	found := unknown(rules.ProtoReflect(), "(buf.validate.message)")
	if len(rules.GetCel()) > 0 || len(rules.GetCelExpression()) > 0 {
		found = append(found, "(buf.validate.message).cel")
	}
	return found
}

// keyed reports whether fd is a map whose keys are text and whose values are messages (Field.Keyed).
func keyed(fd protoreflect.FieldDescriptor) bool {
	return fd.IsMap() && fd.MapKey().Kind() == protoreflect.StringKind && fd.MapValue().Message() != nil
}

// Check returns every field of the files under any of prefixes that holds text, in the set's order, with what each
// declares.
func Check(set *descriptorpb.FileDescriptorSet, prefixes ...string) ([]Field, error) {
	var fields []Field
	err := visit(set, prefixes, func(file string, message protoreflect.MessageDescriptor) {
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			if !privacy.Text(fd) {
				continue
			}
			field := Field{File: file, Name: string(fd.FullName()), Kind: kind(fd)}
			if level := privacy.Level(fd); level != privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED {
				field.Level = level.String()
			}
			if privacy.Withheld(fd) {
				field.Withheld, field.Secret = true, privacy.Secret(fd)
				rules := proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
				// A message rule can read every field of its message, this one among them.
				field.Rules = append(contentRules(rules.ProtoReflect(), "(buf.validate.field)"), messageRules(message)...)
				slices.Sort(field.Rules) // Range's order is undefined
				field.Keyed = keyed(fd)
			}
			fields = append(fields, field)
		}
	})
	return fields, err
}

// visit calls fn with each message of the set's files under any of prefixes, in the set's order, each after the
// messages it nests. A map's synthetic entry is no message of the schema's: its map field speaks for it.
func visit(set *descriptorpb.FileDescriptorSet, prefixes []string,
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

// kind names what a field that holds text holds: string, bytes, map, or the well-known type.
func kind(fd protoreflect.FieldDescriptor) string {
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
	// Withheld is the first field the rule can read that is content or a secret (privacy.Holds), by its full name.
	Withheld string
	// Secret is whether that field is a secret.
	Secret bool
}

// Reaching returns each rule in the files under any of prefixes that can read content or a secret held in another
// message.
func Reaching(set *descriptorpb.FileDescriptorSet, prefixes ...string) ([]Reach, error) {
	var reaches []Reach
	err := visit(set, prefixes, func(file string, message protoreflect.MessageDescriptor) {
		unreported := messageRules(message) // one report per message rule, at the first withheld field it reaches
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			held := privacy.Held(fd)
			if held == nil {
				continue
			}
			found := privacy.Holds(held)
			if found == nil {
				continue
			}
			name, secret := string(found.FullName()), privacy.Secret(found)
			for _, rule := range unreported {
				reaches = append(reaches, Reach{file, string(message.FullName()), rule, name, secret})
			}
			unreported = nil
			rules := proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
			for _, rule := range celRules(rules.ProtoReflect(), "(buf.validate.field)") {
				reaches = append(reaches, Reach{file, string(fd.FullName()), rule, name, secret})
			}
		}
	})
	return reaches, err
}

// celRules returns, by path, each CEL rule set in rules, each predefined rule (an extension), which is CEL too, and
// any rules it cannot read (unknown).
func celRules(rules protoreflect.Message, path string) []string {
	found := unknown(rules, path)
	rules.Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		name := path + "." + string(fd.Name())
		switch {
		case fd.IsExtension() || fd.Name() == "cel" || fd.Name() == "cel_expression":
			found = append(found, name)
		case fd.Message() != nil && !fd.IsList() && !fd.IsMap():
			found = append(found, celRules(v.Message(), name)...)
		}
		return true
	})
	slices.Sort(found) // Range's order is undefined
	return found
}
