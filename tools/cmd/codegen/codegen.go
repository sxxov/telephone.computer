package main

import (
	"fmt"
	"slices"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/reflect/protoreflect"

	"telephone.computer/tools/internal/lang"
	"telephone.computer/tools/internal/privacy"
	"telephone.computer/tools/internal/scope"
)

// api is what the app languages share: every method of the generated files, checked against the conventions.
type api struct {
	methods   []*method                                   // what the screens call on the core
	lifecycle []*method                                   // what the platform adaptor calls on the core: scope.LifecycleService's
	host      []*method                                   // what the core calls on the app: scope.HostService's
	rows      map[protoreflect.FullName]bool              // the rows of observed queries
	responses map[protoreflect.FullName]*protogen.Message // observed queries' responses, with their rows
}

func isHost(s *protogen.Service) bool { return s.Desc.Name() == scope.HostService }

func isLifecycle(s *protogen.Service) bool { return s.Desc.Name() == scope.LifecycleService }

// method is one RPC. An observed one streams snapshots and changes of row, in the shape core.v1.RowChange describes.
type method struct {
	*protogen.Method
	name string // lowerCamel
	fake string // the fake's closure or function that answers it: on, then name in UpperCamel
	row  *protogen.Message
}

func buildAPI(files []*protogen.File) (*api, error) {
	a := &api{rows: map[protoreflect.FullName]bool{}, responses: map[protoreflect.FullName]*protogen.Message{}}
	names := map[string]string{}
	for _, f := range files {
		for _, s := range f.Services {
			for _, m := range s.Methods {
				if m.Desc.IsStreamingClient() {
					return nil, fmt.Errorf("%s: client streaming is not supported", m.Desc.FullName())
				}
				name := formatLowerCamel(string(m.Desc.Name()))
				x := &method{Method: m, name: name, fake: "on" + strings.ToUpper(name[:1]) + name[1:]}
				if other, ok := names[x.name]; ok {
					return nil, fmt.Errorf("%s and %s share the client name %s", m.Desc.FullName(), other, x.name)
				}
				names[x.name] = string(m.Desc.FullName())
				if isHost(s) {
					if m.Desc.IsStreamingServer() {
						return nil, fmt.Errorf("%s: the platform host's methods answer once", m.Desc.FullName())
					}
					a.host = append(a.host, x)
					continue
				}
				if isLifecycle(s) {
					if m.Desc.IsStreamingServer() {
						return nil, fmt.Errorf("%s: the lifecycle service's methods answer once", m.Desc.FullName())
					}
					a.lifecycle = append(a.lifecycle, x)
					continue
				}
				if m.Desc.IsStreamingServer() {
					row, err := findObservedRow(m.Output)
					if err != nil {
						return nil, fmt.Errorf("%s: %w", m.Desc.FullName(), err)
					}
					x.row, a.rows[row.Desc.FullName()], a.responses[m.Output.Desc.FullName()] = row, true, row
				}
				a.methods = append(a.methods, x)
			}
		}
		if err := visitMessages(f.Messages, checkMessage); err != nil {
			return nil, err
		}
	}
	return a, nil
}

// findObservedRow checks an observed query's response against the convention and returns its row.
func findObservedRow(m *protogen.Message) (*protogen.Message, error) {
	f := m.Fields
	if len(f) != 3 || f[0].Desc.Name() != "snapshot" || f[0].Desc.Kind() != protoreflect.BoolKind ||
		f[1].Desc.Name() != "rows" || !f[1].Desc.IsList() || f[1].Message == nil ||
		f[2].Desc.Name() != "changes" || f[2].Message == nil || f[2].Message.Desc.FullName() != "core.v1.RowChange" ||
		f[0].Desc.Number() != 1 || f[1].Desc.Number() != 2 || f[2].Desc.Number() != 3 {
		return nil, fmt.Errorf("%s must be `bool snapshot = 1; repeated <Row> rows = 2; repeated RowChange changes = 3;`",
			m.Desc.Name())
	}
	row := f[1].Message
	if len(row.Fields) == 0 || row.Fields[0].Desc.Name() != "key" || row.Fields[0].Desc.Number() != 1 ||
		row.Fields[0].Desc.Kind() != protoreflect.StringKind {
		return nil, fmt.Errorf("observed row %s must start with `string key = 1`", row.Desc.Name())
	}
	return row, nil
}

func visitMessages(ms []*protogen.Message, fn func(*protogen.Message) error) error {
	for _, m := range ms {
		if err := fn(m); err != nil {
			return err
		}
		if err := visitMessages(m.Messages, fn); err != nil {
			return err
		}
	}
	return nil
}

// checkMessage holds a message to the shapes the app languages support: a oneof is a message of its own whose cases are
// messages nested in it, and fields are strings, bools, 32- and 64-bit integers, enums, messages and timestamps, a
// message or timestamp marked optional when it may be absent. No field takes the name of a Swift printer, which as a
// stored property would replace the redacting one.
func checkMessage(m *protogen.Message) error {
	for _, f := range m.Fields {
		if err := checkSupported(f); err != nil {
			return fmt.Errorf("%s: %w", f.Desc.FullName(), err)
		}
		if printers[f.Desc.JSONName()] {
			return fmt.Errorf("%s: a field may not be named %s, which Swift's printers use", f.Desc.FullName(),
				f.Desc.JSONName())
		}
	}
	if hasOneof(m) && !isSealed(m.Desc) {
		return fmt.Errorf("%s: a oneof must be the message's only member", m.Desc.FullName())
	}
	for _, f := range m.Fields {
		if isSealed(m.Desc) && (f.Message == nil || f.Message.Desc.Parent() != m.Desc) {
			return fmt.Errorf("%s: each case of a oneof must be a message nested in %s", f.Desc.FullName(), m.Desc.Name())
		}
	}
	return nil
}

func checkSupported(f *protogen.Field) error {
	switch {
	case f.Desc.IsMap():
		return fmt.Errorf("maps are not supported")
	case f.Desc.HasOptionalKeyword() && f.Message == nil:
		return fmt.Errorf("optional is supported only on a message or timestamp")
	case f.Message != nil:
		if f.Message.Desc.FullName().Parent() == "google.protobuf" && !isTimestamp(f) {
			return fmt.Errorf("only %s is supported", privacy.Timestamp)
		}
		return nil
	case f.Desc.IsList():
		return fmt.Errorf("repeated %s is not supported; repeat a message", f.Desc.Kind())
	case f.Enum != nil:
		return nil
	}
	if _, ok := scalars[f.Desc.Kind()]; !ok {
		return fmt.Errorf("%s is not supported", f.Desc.Kind())
	}
	return nil
}

// isTimestamp reports whether f holds a google.protobuf.Timestamp, the one message of that package a schema may use
// (checkSupported), which each language gives its own time type.
func isTimestamp(f *protogen.Field) bool {
	return f.Message != nil && f.Message.Desc.FullName() == privacy.Timestamp
}

// listHeld returns the messages m's fields hold, in field order, each a struct of go-server's own: every one but a
// Timestamp, which is a time.Time.
func listHeld(m *protogen.Message) []*protogen.Message {
	var held []*protogen.Message
	for _, f := range m.Fields {
		if f.Message != nil && !isTimestamp(f) {
			held = append(held, f.Message)
		}
	}
	return held
}

// printers are the Swift names of CustomStringConvertible's and CustomDebugStringConvertible's requirements.
var printers = lang.SplitWordSet("description debugDescription")

// scalar is how each app language spells a scalar kind; read names the runtime's reader and writer.
type scalar struct{ swift, kotlin, swiftZero, kotlinZero, read string }

var scalars = map[protoreflect.Kind]scalar{
	protoreflect.StringKind: {"String", "String", `""`, `""`, "string"},
	protoreflect.BoolKind:   {"Bool", "Boolean", "false", "false", "bool"},
	protoreflect.Int32Kind:  {"Int32", "Int", "0", "0", "int32"},
	protoreflect.Int64Kind:  {"Int64", "Long", "0", "0L", "int64"},
	protoreflect.Uint32Kind: {"UInt32", "Int", "0", "0", "uint32"},
	protoreflect.Uint64Kind: {"UInt64", "Long", "0", "0L", "uint64"},
}

// isSealed reports a message that is a single oneof, which becomes a Swift enum or a Kotlin sealed interface. An
// optional field's oneof is protobuf's own, synthetic, and no oneof of ours.
func isSealed(m protoreflect.MessageDescriptor) bool {
	return m.Oneofs().Len() == 1 && !m.Oneofs().Get(0).IsSynthetic() &&
		m.Oneofs().Get(0).Fields().Len() == m.Fields().Len()
}

// hasOneof reports a message with a oneof of ours: an optional field's synthetic oneof is protobuf's.
func hasOneof(m *protogen.Message) bool {
	return slices.ContainsFunc(m.Oneofs, func(o *protogen.Oneof) bool { return !o.Desc.IsSynthetic() })
}

// isOptional reports a message or timestamp field that may be absent: Kotlin's nullable, Swift's optional, which decode
// without it. Every other message field is required, as are enums.
func isOptional(f *protogen.Field) bool { return f.Desc.HasOptionalKeyword() }

// redacts reports a struct or data class with a field that may not print (privacy.IsPrintable), whose printers it
// replaces so the field prints as shared/sensitive's types do on the server. A sealed message has no field of its own
// to print: each case's message redacts its own.
func redacts(m *protogen.Message) bool {
	return !isSealed(m.Desc) && slices.ContainsFunc(m.Fields, func(f *protogen.Field) bool {
		return !privacy.IsPrintable(f.Desc)
	})
}

// isPayloadless reports a case whose message has no fields: a Swift case without a value, a Kotlin data object.
func isPayloadless(f *protogen.Field) bool { return len(f.Message.Fields) == 0 }

// findCaseDoc is a oneof case's comment, or its message's when the case has none.
func findCaseDoc(f *protogen.Field) protogen.Comments {
	if f.Comments.Leading != "" {
		return f.Comments.Leading
	}
	return f.Message.Comments.Leading
}

// formatTypeName is a message's or enum's name, qualified by the messages it nests in.
func formatTypeName(d protoreflect.Descriptor) string {
	name := string(d.Name())
	for p := d.Parent(); p != nil; p = p.Parent() {
		if _, ok := p.(protoreflect.MessageDescriptor); !ok {
			break
		}
		name = string(p.Name()) + "." + name
	}
	return name
}

// listCases returns an enum's values without the zero value, so the apps' enums are closed: an unset enum fails
// decoding.
func listCases(e *protogen.Enum) []*protogen.EnumValue {
	return e.Values[1:]
}

// formatCaseName is a value's name without its enum's prefix, in UPPER_SNAKE.
func formatCaseName(e *protogen.Enum, v *protogen.EnumValue) string {
	return strings.TrimPrefix(string(v.Desc.Name()), strings.ToUpper(lang.FormatSnake(string(e.Desc.Name())))+"_")
}

// formatLowerCamel turns UpperCamel or UPPER_SNAKE into lowerCamel.
func formatLowerCamel(s string) string {
	if strings.Contains(s, "_") || strings.ToUpper(s) == s {
		parts := strings.Split(strings.ToLower(s), "_")
		for i := 1; i < len(parts); i++ {
			parts[i] = strings.ToUpper(parts[i][:1]) + parts[i][1:]
		}
		return strings.Join(parts, "")
	}
	return strings.ToLower(s[:1]) + s[1:]
}

// isDropped reports a case message with no fields, which becomes a case without a value instead of a type.
func (a *api) isDropped(m *protogen.Message) bool {
	parent, ok := m.Desc.Parent().(protoreflect.MessageDescriptor)
	return ok && len(m.Fields) == 0 && isSealed(parent)
}

func formatHeader(comment string) string {
	return comment + " Code generated by tools/cmd/codegen. DO NOT EDIT."
}

// formatPascal names a schema file's output: core/v1/chat.proto is Chat.
func formatPascal(f *protogen.File) string {
	path := f.Desc.Path()
	base := formatLowerCamel(strings.TrimSuffix(path[strings.LastIndex(path, "/")+1:], ".proto"))
	return strings.ToUpper(base[:1]) + base[1:]
}
