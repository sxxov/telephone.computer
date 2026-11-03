// Command sensitivity fails when a field of the server API that holds text does not declare how sensitive it is. It
// builds the repository's buf workspace into descriptors, and checks every field in the api/ files that holds text, as
// tools/internal/privacy decides it (privacy.Text): a string or bytes field, repeated or not; a map with a string or
// bytes key or value; and the well-known types that wrap or hold strings. An unset option, or its zero
// (SENSITIVITY_UNSPECIFIED), fails.
//
// It also fails a CONTENT field whose protovalidate rules do more than bound its size. The server's interceptor runs
// every rule on every request, and a violation travels back to the client and into the error it returns: a rule that
// tests the content (a pattern, a prefix, a list, a CEL expression) can echo it, and its verdict says something about
// it. Size bounds name only the bound.
//
//	sensitivity [-dry-run] [-verbose] [-yes] [-prefix api/]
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
	prefix := flag.String("prefix", "api/", "check the schema files whose path starts with this")
	flag.Parse()
	if *dryRun {
		fmt.Printf("buf build -o - (from the repository root); check %s*.proto for the %s option\n", *prefix, option)
		return
	}
	set, err := build(".")
	if err == nil {
		err = report(set, *prefix, *verbose, os.Stdout)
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

func report(set *descriptorpb.FileDescriptorSet, prefix string, verbose bool, stdout io.Writer) error {
	fields, err := Check(set, prefix)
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
			missing = append(missing, fmt.Sprintf("%s: %s is content, so it may bound only its size, but declares %s",
				field.File, field.Name, rule))
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("%d fields without a sensitivity or with content rules:\n%s", len(missing),
			strings.Join(missing, "\n"))
	}
	_, _ = fmt.Fprintf(stdout, "sensitivity: %d fields in %s, each declares one\n", len(fields), prefix)
	return nil
}

// Field is one field that holds text.
type Field struct {
	File, Name, Kind string
	// Level is the enum value the field declares, such as SENSITIVITY_CONTENT, or empty when it declares none.
	Level string
	// Rules are the protovalidate rules a CONTENT field declares beyond its size, which it may not.
	Rules []string
}

// sizeRules are the protovalidate rules a CONTENT field may declare, by the rules message that holds them: bounds on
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
	var found []string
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

// messageRules returns the rules of md that can read any of its fields: its CEL rules.
func messageRules(md protoreflect.MessageDescriptor) []string {
	rules := proto.GetExtension(md.Options(), validate.E_Message).(*validate.MessageRules)
	if len(rules.GetCel()) > 0 || len(rules.GetCelExpression()) > 0 {
		return []string{"(buf.validate.message).cel"}
	}
	return nil
}

// Check returns every field of the files under prefix that holds text, in the set's order, with what each declares.
func Check(set *descriptorpb.FileDescriptorSet, prefix string) ([]Field, error) {
	files, err := protodesc.NewFiles(set)
	if err != nil {
		return nil, err
	}
	var fields []Field
	for _, path := range set.GetFile() {
		if !strings.HasPrefix(path.GetName(), prefix) {
			continue
		}
		file, err := files.FindFileByPath(path.GetName())
		if err != nil {
			return nil, err
		}
		fields = walk(fields, file.Path(), file.Messages())
	}
	return fields, nil
}

// walk appends the fields that hold text of each message, after those of the messages it nests.
func walk(fields []Field, file string, messages protoreflect.MessageDescriptors) []Field {
	for i := range messages.Len() {
		message := messages.Get(i)
		if message.IsMapEntry() {
			continue
		}
		fields = walk(fields, file, message.Messages())
		for j := range message.Fields().Len() {
			fd := message.Fields().Get(j)
			if !privacy.Text(fd) {
				continue
			}
			field := Field{File: file, Name: string(fd.FullName()), Kind: kind(fd)}
			level := privacy.Level(fd)
			if level != privacyv1.Sensitivity_SENSITIVITY_UNSPECIFIED {
				field.Level = level.String()
			}
			if level == privacyv1.Sensitivity_SENSITIVITY_CONTENT {
				rules := proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
				// A message rule can read every field of its message, this content among them.
				field.Rules = append(contentRules(rules.ProtoReflect(), "(buf.validate.field)"), messageRules(message)...)
				slices.Sort(field.Rules) // Range's order is undefined
			}
			fields = append(fields, field)
		}
	}
	return fields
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
