package main

import (
	"fmt"
	"math"
	"path"
	"strings"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// bound is one length, count or range a field's protovalidate rules state, which code reads as a generated constant
// instead of a copy: messages' repeated.max_items is UploadWindowRequest_MessagesMaxItems in Go, messagesMaxItems in
// Swift and MESSAGES_MAX_ITEMS in Kotlin.
type bound struct {
	field *protogen.Field
	rule  string // the rule's name in snake case, items_ before a repeated field's items' rule: max_items, items_max_len
	path  string // where the schema states it: repeated.max_items, repeated.items.string.max_len
	value protoreflect.Value
	count bool // a length or a count, an Int in the apps; else a range on the field's own values, of the field's type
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

// literal is a bound's value as a number literal, which Go, Swift and Kotlin all read.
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
		_ = visitMessages(f.Messages, func(m *protogen.Message) error {
			bounds := boundsOf(m)
			if len(bounds) == 0 {
				return nil
			}
			g := written[f.GoImportPath]
			if g == nil {
				g = gen.NewGeneratedFile(path.Dir(f.Desc.Path())+"/bounds.codegen.go", f.GoImportPath)
				g.P(formatHeader("//"))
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

// swiftBounds writes m's bounds as static constants in an extension of its struct: a length or a count as an Int, a
// range as the field's own type.
func swiftBounds(b *strings.Builder, m *protogen.Message) {
	bounds := boundsOf(m)
	if len(bounds) == 0 {
		return
	}
	fmt.Fprintf(b, "\nextension %s {\n", formatTypeName(m.Desc))
	for _, x := range bounds {
		t := "Int"
		if !x.count {
			t = scalars[x.field.Desc.Kind()].swift
		}
		fmt.Fprintf(b, "    /// The %s\n    public static let %s%s: %s = %s\n", x.doc(), x.field.Desc.JSONName(),
			camel(x.rule), t, x.literal())
	}
	b.WriteString("}\n")
}

// kotlinBounds writes m's bounds as constants in its companion object: a length or a count as an Int, a range as the
// field's own type, which kotlinFits checks holds it.
func kotlinBounds(b *strings.Builder, m *protogen.Message, in string) {
	bounds := boundsOf(m)
	for _, x := range bounds {
		fmt.Fprintf(b, "%s// The %s\n%sconst val %s_%s: %s = %s\n", in, x.doc(), in,
			strings.ToUpper(string(x.field.Desc.Name())), strings.ToUpper(x.rule), x.kotlin(), x.literal())
	}
	if len(bounds) > 0 {
		b.WriteString("\n")
	}
}

// kotlin is the Kotlin type of b's constant.
func (b bound) kotlin() string {
	if b.count {
		return "Int"
	}
	return scalars[b.field.Desc.Kind()].kotlin
}

// checkKotlinBounds fails on a bound of m that its Kotlin type cannot hold: Kotlin's Int and Long are signed, so an
// unsigned bound may pass them, as a uint32's past Int's range.
func checkKotlinBounds(m *protogen.Message) error {
	for _, x := range boundsOf(m) {
		most := uint64(math.MaxInt32)
		if x.kotlin() == "Long" {
			most = math.MaxInt64
		}
		v, unsigned := x.value.Interface().(uint64)
		if u, ok := x.value.Interface().(uint32); ok {
			v, unsigned = uint64(u), true
		}
		if unsigned && v > most {
			return fmt.Errorf("%s: its %s, %s, is past Kotlin's %s", x.field.Desc.FullName(), x.path, x.literal(),
				x.kotlin())
		}
	}
	return nil
}
