package main

import (
	"fmt"
	"strconv"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/proto"

	routesv1 "telephone.computer/tools/cmd/codegen/gen/routes/v1"
)

// link is one case of a route message with its deep-link path, split into segments.
type link struct {
	field    *protogen.Field // the case
	segments []segment
}

// segment is a literal path segment, or a {field} that holds one of the case's string fields.
type segment struct {
	literal string
	field   *protogen.Field
}

// writeDeepLinks renders the deep-link functions of every sealed message whose cases carry routes.v1.deep_link.
func writeDeepLinks(m *protogen.Message, b *strings.Builder, render func(*protogen.Message, []link) string) error {
	if !isSealed(m.Desc) {
		return nil
	}
	var links []link
	for _, f := range m.Fields {
		options := f.Message.Desc.Options()
		if !proto.HasExtension(options, routesv1.E_DeepLink) {
			continue
		}
		l, err := parseLink(f, proto.GetExtension(options, routesv1.E_DeepLink).(string))
		if err != nil {
			return fmt.Errorf("%s: %w", f.Message.Desc.FullName(), err)
		}
		links = append(links, l)
	}
	switch len(links) {
	case 0:
		return nil
	case len(m.Fields):
		b.WriteString(render(m, links))
		return nil
	}
	return fmt.Errorf("%s: every case needs a deep link, or none", m.Desc.FullName())
}

// parseLink splits a path like /chats/{chat_key}; each of the case's fields must appear once, as a string.
func parseLink(f *protogen.Field, path string) (link, error) {
	l, used := link{field: f}, map[string]bool{}
	for _, s := range strings.Split(strings.Trim(path, "/"), "/") {
		name, ok := strings.CutPrefix(s, "{")
		if !ok {
			l.segments = append(l.segments, segment{literal: s})
			continue
		}
		name = strings.TrimSuffix(name, "}")
		var field *protogen.Field
		for _, x := range f.Message.Fields {
			if string(x.Desc.Name()) == name && x.Desc.Kind().String() == "string" && !x.Desc.IsList() {
				field = x
			}
		}
		if field == nil || used[name] {
			return l, fmt.Errorf("{%s} in %q is not a string field used once", name, path)
		}
		used[name] = true
		l.segments = append(l.segments, segment{field: field})
	}
	if len(used) != len(f.Message.Fields) {
		return l, fmt.Errorf("%q must name every field", path)
	}
	return l, nil
}

// formatPath renders the link's path as quoted literals joined with escape(field) calls.
func (l link) formatPath(escape func(*protogen.Field) string) string {
	var parts []string
	literal := ""
	for _, s := range l.segments {
		literal += "/"
		if s.field == nil {
			literal += s.literal
			continue
		}
		parts, literal = append(parts, strconv.Quote(literal), escape(s.field)), ""
	}
	if literal != "" || len(parts) == 0 {
		parts = append(parts, strconv.Quote(literal))
	}
	return strings.Join(parts, " + ")
}

// formatCondition returns the condition under which path segments s, of length count, name this link.
func (l link) formatCondition(count string) string {
	conditions := []string{fmt.Sprintf("%s == %d", count, len(l.segments))}
	for i, s := range l.segments {
		if s.field == nil {
			conditions = append(conditions, fmt.Sprintf("s[%d] == %q", i, s.literal))
		}
	}
	return strings.Join(conditions, " && ")
}

// formatArgs returns the case's fields as name and segment index, rendered with format.
func (l link) formatArgs(format func(f *protogen.Field, i int) string) string {
	var formatArgs []string
	for i, s := range l.segments {
		if s.field != nil {
			formatArgs = append(formatArgs, format(s.field, i))
		}
	}
	return strings.Join(formatArgs, ", ")
}

func generateSwiftDeepLink(m *protogen.Message, links []link) string {
	var format, parse strings.Builder
	for _, l := range links {
		value := "." + formatSwiftSealedCase(l.field)
		pattern := "case " + value
		if !isPayloadless(l.field) {
			pattern += "(let v)"
			value += "(.init(" + l.formatArgs(func(f *protogen.Field, i int) string {
				return fmt.Sprintf("%s: s[%d]", formatSwiftName(f.Desc.JSONName()), i)
			}) + "))"
		}
		fmt.Fprintf(&format, "        %s: return %s\n", pattern, l.formatPath(func(f *protogen.Field) string {
			return "DeepLink.escape(v." + formatSwiftName(f.Desc.JSONName()) + ")"
		}))
		fmt.Fprintf(&parse, "        if %s { self = %s; return }\n", l.formatCondition("s.count"), value)
	}
	return fmt.Sprintf("\nextension %s {\n    /// The deep-link path of this route.\n    public var deepLink: String {\n"+
		"        switch self {\n%s        }\n    }\n\n    /// The route a deep-link path names, or nil.\n"+
		"    public init?(deepLink path: String) {\n        let s = DeepLink.segments(path)\n%s        return nil\n    }\n}\n",
		formatTypeName(m.Desc), format.String(), parse.String())
}

func generateKotlinDeepLink(m *protogen.Message, links []link) string {
	var format, parse strings.Builder
	name := formatTypeName(m.Desc)
	for _, l := range links {
		t := name + "." + string(l.field.Message.Desc.Name())
		pattern, value := t, t
		if !isPayloadless(l.field) {
			pattern = "is " + t
			value += "(" + l.formatArgs(func(f *protogen.Field, i int) string {
				return fmt.Sprintf("%s = s[%d]", formatKotlinName(f.Desc.JSONName()), i)
			}) + ")"
		}
		fmt.Fprintf(&format, "        %s -> %s\n", pattern, l.formatPath(func(f *protogen.Field) string {
			return "DeepLink.escape(" + formatKotlinName(f.Desc.JSONName()) + ")"
		}))
		fmt.Fprintf(&parse, "    if (%s) return %s\n", l.formatCondition("s.size"), value)
	}
	return fmt.Sprintf("\n// The deep-link path of this route.\nval %s.deepLink: String\n    get() = when (this) {\n%s    }\n\n"+
		"// The route a deep-link path names, or null. The path is percent-encoded.\n"+
		"fun %s.Companion.fromDeepLink(path: String): %s? {\n    val s = DeepLink.segments(path)\n%s    return null\n}\n",
		name, format.String(), name, name, parse.String())
}
