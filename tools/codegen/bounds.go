package main

import (
	"fmt"
	"path"
	"strings"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// bound is one length, count or range a field's protovalidate rules state, which code reads as a generated constant
// instead of a copy: messages' repeated.max_items is UploadWindowRequest_MessagesMaxItems in Go.
type bound struct {
	field *protogen.Field
	rule  string // the rule's name in snake case, items_ before a repeated field's items' rule: max_items, items_max_len
	path  string // where the schema states it: repeated.max_items, repeated.items.string.max_len
	value protoreflect.Value
	count bool // a length or a count; else a range on the field's own values
}

// boundRules are the rules a bound comes from: the lengths and counts of text, bytes and repeated fields, and the
// ranges of numbers. Every other rule (a pattern, a uuid, an enum's defined_only, required) states no number.
var boundRules = []string{"len", "min_len", "max_len", "len_bytes", "min_bytes", "max_bytes", "min_items", "max_items",
	"gt", "gte", "lt", "lte"}

// boundsOf is every bound m's fields state, in field order and then boundRules' order.
func boundsOf(m *protogen.Message) []bound {
	var out []bound
	for _, f := range m.Fields {
		rules, _ := proto.GetExtension(f.Desc.Options(), validate.E_Field).(*validate.FieldRules)
		out = append(out, ruleBounds(f, rules, "", "")...)
	}
	return out
}

// ruleBounds is the bounds of one field's rules, or of its items' rules after prefix.
func ruleBounds(f *protogen.Field, rules *validate.FieldRules, prefix, at string) []bound {
	if rules == nil {
		return nil
	}
	r := rules.ProtoReflect()
	kind := r.WhichOneof(r.Descriptor().Oneofs().ByName("type"))
	if kind == nil {
		return nil
	}
	typed := r.Get(kind).Message()
	var out []bound
	for _, name := range boundRules {
		fd := typed.Descriptor().Fields().ByName(protoreflect.Name(name))
		// A timestamp's or a duration's range is a message, which no number literal spells.
		if fd != nil && fd.Kind() != protoreflect.MessageKind && typed.Has(fd) {
			count := strings.Contains(name, "len") || strings.Contains(name, "bytes") || strings.Contains(name, "items")
			out = append(out, bound{f, prefix + name, at + string(kind.Name()) + "." + name, typed.Get(fd), count})
		}
	}
	if rules.GetRepeated().HasItems() {
		out = append(out, ruleBounds(f, rules.GetRepeated().GetItems(), prefix+"items_", at+"repeated.items.")...)
	}
	return out
}

// camel is a snake-case rule in UpperCamel: max_items is MaxItems.
func camel(rule string) string {
	s := lowerCamel(rule)
	return strings.ToUpper(s[:1]) + s[1:]
}

// literal is a bound's value as a number literal.
func (b bound) literal() string { return fmt.Sprint(b.value.Interface()) }

// doc says where the schema states b, for the comment on its constant after "is the" or "The".
func (b bound) doc() string {
	return fmt.Sprintf("(buf.validate.field).%s of %s.", b.path, b.field.Desc.Name())
}

// goBounds writes bounds.codegen.go beside each Go package's messages that state any bound: one untyped constant for
// each, named for its message, its field and its rule, so a caller compares a length, a count or a value with it.
func goBounds(gen *protogen.Plugin, files []*protogen.File) {
	written := map[protogen.GoImportPath]*protogen.GeneratedFile{}
	for _, f := range files {
		_ = eachMessage(f.Messages, func(m *protogen.Message) error {
			bounds := boundsOf(m)
			if len(bounds) == 0 {
				return nil
			}
			g := written[f.GoImportPath]
			if g == nil {
				g = gen.NewGeneratedFile(path.Dir(f.Desc.Path())+"/bounds.codegen.go", f.GoImportPath)
				g.P(header("//"))
				g.P()
				g.P("package ", f.GoPackageName)
				written[f.GoImportPath] = g
			}
			g.P()
			g.P("// ", m.GoIdent.GoName, "'s bounds, as its fields' protovalidate rules state them.")
			g.P("const (")
			for _, b := range bounds {
				g.P("// ", m.GoIdent.GoName, "_", b.field.GoName, camel(b.rule), " is the ", b.doc())
				g.P(m.GoIdent.GoName, "_", b.field.GoName, camel(b.rule), " = ", b.literal())
			}
			g.P(")")
			return nil
		})
	}
}
