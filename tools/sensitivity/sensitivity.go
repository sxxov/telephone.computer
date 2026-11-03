// Command sensitivity fails when a field of the server API that can carry text or bytes does not declare how
// sensitive it is. It builds the repository's buf workspace, reads each field's (privacy.v1.sensitivity) through the
// generated option, and checks every such field in the api/ files: a string or bytes field, repeated or not; a map
// with a string or bytes key or value; and the well-known types that wrap or hold strings. An unset option, or its
// zero (SENSITIVITY_UNSPECIFIED), fails.
//
//	sensitivity [-dry-run] [-verbose] [-yes] [-prefix api/]
package main

import (
	"bytes"
	"cmp"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"

	privacyv1 "telephone.computer/shared/gen/privacy/v1"
)

// option is the field option every text or bytes field declares.
var option = privacyv1.E_Sensitivity.TypeDescriptor().FullName()

// carriers are message types whose values are, or may hold, strings or bytes.
var carriers = map[string]bool{
	".google.protobuf.StringValue": true, ".google.protobuf.BytesValue": true, ".google.protobuf.Struct": true,
	".google.protobuf.Value": true, ".google.protobuf.ListValue": true, ".google.protobuf.Any": true,
}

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
	cmd := exec.Command("buf", "build", "-o", "-")
	cmd.Dir = dir
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("buf build: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	set := new(descriptorpb.FileDescriptorSet)
	return set, proto.Unmarshal(out, set)
}

func report(set *descriptorpb.FileDescriptorSet, prefix string, verbose bool, stdout io.Writer) error {
	fields := Check(set, prefix)
	var missing []string
	for _, field := range fields {
		if verbose {
			_, _ = fmt.Fprintf(stdout, "%s %s: %s\n", field.File, field.Name, cmp.Or(field.Level, "none declared"))
		}
		if field.Level == "" {
			missing = append(missing, fmt.Sprintf("%s: %s (%s) declares no %s", field.File, field.Name, field.Kind, option))
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("%d fields without a sensitivity:\n%s", len(missing), strings.Join(missing, "\n"))
	}
	_, _ = fmt.Fprintf(stdout, "sensitivity: %d fields in %s, each declares one\n", len(fields), prefix)
	return nil
}

// Field is one field that can carry text or bytes.
type Field struct {
	File, Name, Kind string
	// Level is the enum value the field declares, such as SENSITIVITY_CONTENT, or empty when it declares none.
	Level string
}

// Check returns every field of the files under prefix that can carry text or bytes, with what each declares.
func Check(set *descriptorpb.FileDescriptorSet, prefix string) []Field {
	var fields []Field
	for _, file := range set.GetFile() {
		if !strings.HasPrefix(file.GetName(), prefix) {
			continue
		}
		scope := "." + file.GetPackage()
		for _, message := range file.GetMessageType() {
			fields = walk(fields, file.GetName(), scope, message)
		}
	}
	return fields
}

func walk(fields []Field, file, scope string, message *descriptorpb.DescriptorProto) []Field {
	name := scope + "." + message.GetName()
	maps := map[string]*descriptorpb.DescriptorProto{}
	for _, nested := range message.GetNestedType() {
		if nested.GetOptions().GetMapEntry() {
			maps[name+"."+nested.GetName()] = nested
			continue
		}
		fields = walk(fields, file, name, nested)
	}
	for _, field := range message.GetField() {
		kind := carries(field, maps)
		if kind == "" {
			continue
		}
		level := ""
		if l := proto.GetExtension(field.GetOptions(), privacyv1.E_Sensitivity).(privacyv1.Sensitivity); l != 0 {
			level = l.String()
		}
		fields = append(fields, Field{
			File: file, Name: strings.TrimPrefix(name, ".") + "." + field.GetName(), Kind: kind, Level: level,
		})
	}
	return fields
}

// carries names what a field holds when it can carry text or bytes, and is empty otherwise.
func carries(field *descriptorpb.FieldDescriptorProto, maps map[string]*descriptorpb.DescriptorProto) string {
	kind := field.GetType()
	if kind == descriptorpb.FieldDescriptorProto_TYPE_STRING || kind == descriptorpb.FieldDescriptorProto_TYPE_BYTES {
		return strings.ToLower(strings.TrimPrefix(kind.String(), "TYPE_"))
	}
	if kind != descriptorpb.FieldDescriptorProto_TYPE_MESSAGE {
		return ""
	}
	if entry := maps[field.GetTypeName()]; entry != nil {
		for _, part := range entry.GetField() {
			if carries(part, nil) != "" {
				return "map"
			}
		}
		return ""
	}
	if carriers[field.GetTypeName()] {
		return strings.TrimPrefix(field.GetTypeName(), ".")
	}
	return ""
}
