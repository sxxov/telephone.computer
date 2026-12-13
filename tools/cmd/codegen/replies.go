package main

import (
	"errors"
	"fmt"

	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/reflect/protoreflect"

	"telephone.computer/tools/internal/privacy"
)

var goTimestamppb = protogen.GoImportPath("google.golang.org/protobuf/types/known/timestamppb")

// isReply reports whether m's handler returns a reply struct rather than the proto message: its response holds content
// at any depth (privacy.IsContent). A handler then never holds the response with its content set; the Connect handler
// converts the reply once the handler has returned (proposal 0048). A response with none is the proto message, as
// there is nothing to convert.
func isReply(m *protogen.Method) bool {
	return privacy.Find(m.Output.Desc, privacy.IsContent) != nil
}

// generateReply writes a reply message's struct and its converter to the proto message, then those of the messages it
// holds. The converter is the only code that reveals a reply's content, and it is unexported, so only the Connect
// handler beside it calls it, with what a handler returned.
func (s *goserver) generateReply(m *protogen.Message) error {
	if s.tos[m] {
		return nil
	}
	s.tos[m] = true
	if err := s.generateStruct(m, "reply"); err != nil {
		return err
	}
	g, name := s.g, m.GoIdent.GoName
	var sets []any
	var after [][]any // the statements after the literal: a list's elements, and a time only when it is set
	for _, f := range m.Fields {
		value, err := s.generateReplyValue(f)
		if err != nil {
			return fmt.Errorf("%s: %w", f.Desc.FullName(), err)
		}
		switch {
		case value == nil: // a value the proto message holds as the struct does, a list's whole
			sets = append(sets, f.GoName, ": r.", f.GoName, ",\n")
		case f.Desc.IsList():
			after = append(after, append(append([]any{"for _, v := range r.", f.GoName, " {\nm.", f.GoName,
				" = append(m.", f.GoName, ", "}, value("v")...), ")\n}"))
		case s.isTimestamp(f):
			// A zero time is a time the handler did not set, which the response leaves unset too.
			after = append(after, append(append([]any{"if !r.", f.GoName, ".IsZero() {\nm.", f.GoName, " = "},
				value("r."+f.GoName)...), "\n}"))
		default:
			sets = append(append(append(sets, f.GoName, ": "), value("r."+f.GoName)...), ",\n")
		}
	}
	g.P()
	g.P("func to", name, "(r ", name, ") *", m.GoIdent, " {")
	if len(after) == 0 {
		g.P(append(append([]any{"return &", m.GoIdent, "{\n"}, sets...), "}")...)
	} else {
		g.P(append(append([]any{"m := &", m.GoIdent, "{\n"}, sets...), "}")...)
		for _, statement := range after {
			g.P(statement...)
		}
		g.P("return m")
	}
	g.P("}")
	for _, n := range s.listHeld(m) {
		if err := s.generateReply(n); err != nil {
			return err
		}
	}
	return nil
}

// generateReplyValue returns what converts one value of a reply field, named by the expression it is given, into the
// proto message's, or nil for a value the message holds as the struct does. generateStruct has refused every shape the
// struct has no type for; a reply refuses two more.
func (s *goserver) generateReplyValue(f *protogen.Field) (func(v string) []any, error) {
	content, kind := privacy.IsContent(f.Desc), f.Desc.Kind()
	switch {
	case privacy.IsSecret(f.Desc):
		return nil, errors.New("a secret is not supported in a server reply: only the packages that issue one " +
			"(scope.SecretFields) write it, into a response they build, so its response may hold no content")
	case content && kind == protoreflect.BytesKind:
		return nil, errors.New("content in bytes is not supported in a server reply yet: its converter may reveal " +
			"only a sensitive.Text")
	case content:
		return func(v string) []any { return []any{goSensitive.Ident("RevealText"), "(", v, ")"} }, nil
	case s.isTimestamp(f):
		return func(v string) []any { return []any{goTimestamppb.Ident("New"), "(", v, ")"} }, nil
	case f.Message != nil:
		return func(v string) []any { return []any{"to", f.Message.GoIdent.GoName, "(", v, ")"} }, nil
	}
	return nil, nil
}
