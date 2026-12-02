package main

import (
	"fmt"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"

	"telephone.computer/shared/sensitive"
	"telephone.computer/tools/internal/lang"
	"telephone.computer/tools/internal/privacy"
)

type kotlin struct{ pkg string }

func (k kotlin) listRuntime() map[string]string {
	return map[string]string{
		lang.FormatKotlinPath(k.pkg, "Runtime.kt"): k.wrapInPackage(readRuntimeFile("Runtime.kt")),
		lang.FormatKotlinPath(k.pkg, "Wire.kt"):    k.wrapInPackage(readRuntimeFile("Wire.kt")),
		// The types are immutable, so Compose may skip recomposing for equal values: the app's compiler reads this.
		"compose-stability.conf": formatHeader("//") + "\n" + k.pkg + ".*\n",
	}
}

// wrapInPackage moves a runtime file into the generated package.
func (k kotlin) wrapInPackage(body string) string {
	return strings.Replace(body, "package computer.telephone.core.client", "package "+k.pkg, 1)
}

func (k kotlin) generateFile(a *api, f *protogen.File) (string, string, error) {
	if err := visitMessages(f.Messages, checkKotlinBounds); err != nil {
		return "", "", err
	}
	var b strings.Builder
	for _, e := range f.Enums {
		facts, err := planFacts(e)
		if err != nil {
			return "", "", err
		}
		writeKotlinEnum(&b, e, "", facts)
	}
	for _, m := range f.Messages {
		writeKotlinType(&b, a, m, "", "")
	}
	for _, m := range f.Messages {
		if err := writeDeepLinks(m, &b, generateKotlinDeepLink); err != nil {
			return "", "", err
		}
	}
	imports := ""
	if strings.Contains(b.String(), "Instant") {
		imports = "\nimport java.time.Instant\n"
	}
	return lang.FormatKotlinPath(k.pkg, formatPascal(f)+".kt"), fmt.Sprintf("%s\n// Source: %s\n\npackage %s\n%s%s", formatHeader("//"),
		f.Desc.Path(), k.pkg, imports, b.String()), nil
}

func writeKotlinEnum(b *strings.Builder, e *protogen.Enum, in string, facts map[*protogen.EnumValue]planFact) {
	params := "override val number: Int"
	if facts != nil {
		params = `
    override val number: Int,
    val seats: Int,
    val monthlyMemorisedMessages: Long,
    val soldInStores: Boolean,
`
	}
	fmt.Fprintf(b, "\n%s%senum class %s(%s) : ProtoEnum {\n", lang.FormatDoc(string(e.Comments.Leading), in, "//"), in,
		e.Desc.Name(), params)
	for _, v := range listCases(e) {
		args := fmt.Sprint(v.Desc.Number())
		if f, ok := facts[v]; ok {
			args = fmt.Sprintf("%s, %d, %dL, %t", args, f.seats, f.monthlyMemorisedMessages, f.soldInStores)
		}
		fmt.Fprintf(b, "%s%s    %s(%s),\n", lang.FormatDoc(string(v.Comments.Leading), in+"    ", "//"), in, formatCaseName(e, v), args)
	}
	fmt.Fprintf(b, "%s}\n", in)
}

// writeKotlinType writes a message as a data class, a data object when it has no fields, or a sealed interface, each
// with its codec; a data class prints the fields it may not as shared/sensitive's Redacted. parent is the sealed
// interface a case implements.
func writeKotlinType(b *strings.Builder, a *api, m *protogen.Message, in, parent string) {
	name, supers := string(m.Desc.Name()), []string{}
	if parent != "" {
		supers = append(supers, parent)
	}
	if a.rows[m.Desc.FullName()] {
		supers = append(supers, "ObservedRow")
	}
	row := a.responses[m.Desc.FullName()]
	if row != nil {
		supers = append(supers, "ObservedResponse<"+formatTypeName(row.Desc)+">")
	}
	codec := formatTypeName(m.Desc)
	switch {
	case isSealed(m.Desc):
		fmt.Fprintf(b, "\n%s%ssealed interface %s%s {", lang.FormatDoc(string(m.Comments.Leading), in, "//"), in, name, formatExtends(supers))
	case len(m.Fields) == 0:
		fmt.Fprintf(b, "\n%s%sdata object %s%s {", lang.FormatDoc(string(m.Comments.Leading), in, "//"), in, name,
			formatExtends(append(supers, "ProtoCodec<"+codec+">")))
	default:
		fmt.Fprintf(b, "\n%s%sdata class %s(\n", lang.FormatDoc(string(m.Comments.Leading), in, "//"), in, name)
		for _, f := range m.Fields {
			override := ""
			if a.rows[m.Desc.FullName()] && f.Desc.Name() == "key" || row != nil {
				override = "override "
			}
			t := formatKotlinField(f)
			if isOptional(f) {
				t += "? = null"
			} else if zero := formatKotlinZero(f); zero != "" {
				t += " = " + zero
			}
			fmt.Fprintf(b, "%s%s    %sval %s: %s,\n", lang.FormatDoc(string(f.Comments.Leading), in+"    ", "//"), in, override,
				formatKotlinName(f.Desc.JSONName()), t)
		}
		fmt.Fprintf(b, "%s)%s {", in, formatExtends(supers))
		if redacts(m) {
			writeKotlinRedacting(b, m, in+"    ")
		}
	}
	for _, e := range m.Enums {
		writeKotlinEnum(b, e, in+"    ", nil)
	}
	for _, n := range m.Messages {
		if a.isDropped(n) {
			fmt.Fprintf(b, "\n%s%s    data object %s : %s\n", lang.FormatDoc(string(n.Comments.Leading), in+"    ", "//"), in, n.Desc.Name(), name)
		} else if isSealed(m.Desc) {
			writeKotlinType(b, a, n, in+"    ", name)
		} else {
			writeKotlinType(b, a, n, in+"    ", "")
		}
	}
	if len(m.Fields) == 0 {
		fmt.Fprintf(b, "\n%s    override fun read(r: ProtoReader): %s {\n%s        while (true) r.skip(r.next() ?: break)\n"+
			"%s        return this\n%s    }\n\n%s    override fun write(w: ProtoWriter, value: %s) {}\n%s}\n",
			in, codec, in, in, in, in, codec, in)
		return
	}
	fmt.Fprintf(b, "\n%s    companion object : ProtoCodec<%s> {\n", in, codec)
	writeKotlinBounds(b, m, in+"        ")
	writeKotlinCodec(b, m, in+"        ")
	fmt.Fprintf(b, "%s    }\n%s}\n", in, in)
}

// writeKotlinRedacting writes the toString of a data class with fields it may not print: the data class's own format,
// with each such field as shared/sensitive's Redacted, as the server's sensitive types print.
func writeKotlinRedacting(b *strings.Builder, m *protogen.Message, in string) {
	fields := make([]string, 0, len(m.Fields))
	for _, f := range m.Fields {
		value := sensitive.Redacted
		if privacy.IsPrintable(f.Desc) {
			value = "${" + formatKotlinName(f.Desc.JSONName()) + "}"
		}
		fields = append(fields, f.Desc.JSONName()+"="+value)
	}
	fmt.Fprintf(b, "\n%soverride fun toString(): String = \"%s(%s)\"\n", in, m.Desc.Name(), strings.Join(fields, ", "))
}

func formatExtends(supers []string) string {
	if len(supers) == 0 {
		return ""
	}
	return " : " + strings.Join(supers, ", ")
}

func formatKotlinField(f *protogen.Field) string {
	t := ""
	switch {
	case f.Message != nil && f.Message.Desc.FullName() == privacy.Timestamp:
		t = "Instant"
	case f.Message != nil:
		t = formatTypeName(f.Message.Desc)
	case f.Enum != nil:
		t = formatTypeName(f.Enum.Desc)
	default:
		t = scalars[f.Desc.Kind()].kotlin
	}
	if f.Desc.IsList() {
		return "List<" + t + ">"
	}
	return t
}

func formatKotlinZero(f *protogen.Field) string {
	switch {
	case f.Desc.IsList():
		return "emptyList()"
	case f.Message != nil || f.Enum != nil:
		return ""
	}
	return scalars[f.Desc.Kind()].kotlinZero
}

// writeKotlinCodec writes a companion's read and write: decode fails on a missing enum, message or case, and an
// optional message is null when absent.
func writeKotlinCodec(b *strings.Builder, m *protogen.Message, in string) {
	name := formatTypeName(m.Desc)
	var locals, reads, writes, args []string
	if isSealed(m.Desc) {
		locals = []string{"var value: " + name + "? = null"}
		for _, f := range m.Fields {
			num, t := f.Desc.Number(), formatTypeName(f.Message.Desc)
			if isPayloadless(f) {
				reads = append(reads, fmt.Sprintf("%d -> { r.skip(tag); value = %s }", num, t))
				writes = append(writes, fmt.Sprintf("%s -> w.empty(%d)", t, num))
			} else {
				reads = append(reads, fmt.Sprintf("%d -> value = r.message(%s)", num, t))
				writes = append(writes, fmt.Sprintf("is %s -> w.message(%d, value, %s)", t, num, t))
			}
		}
		args = []string{fmt.Sprintf("required(value, %q)", m.Oneofs[0].Desc.FullName())}
		writes = []string{"when (value) {\n" + in + "        " + strings.Join(writes, "\n"+in+"        ") + "\n" + in + "    }"}
	} else {
		for _, f := range m.Fields {
			n, num, read := formatKotlinName(f.Desc.JSONName()), f.Desc.Number(), formatKotlinRead(f)
			switch zero := formatKotlinZero(f); {
			case f.Desc.IsList():
				locals = append(locals, fmt.Sprintf("val %s = mutableListOf<%s>()", n, strings.TrimSuffix(strings.TrimPrefix(formatKotlinField(f), "List<"), ">")))
				reads = append(reads, fmt.Sprintf("%d -> %s += %s", num, n, read))
				writes = append(writes, fmt.Sprintf("for (v in value.%s) w.message(%d, v, %s)", n, num, formatKotlinCodec(f)))
				args = append(args, n+" = "+n)
			case isOptional(f):
				locals = append(locals, fmt.Sprintf("var %s: %s? = null", n, formatKotlinField(f)))
				reads = append(reads, fmt.Sprintf("%d -> %s = %s", num, n, read))
				args = append(args, n+" = "+n)
				writes = append(writes, "value."+n+"?.let { "+formatKotlinWrite(f, num, "it")+" }")
			case zero == "":
				locals = append(locals, fmt.Sprintf("var %s: %s? = null", n, formatKotlinField(f)))
				reads = append(reads, fmt.Sprintf("%d -> %s = %s", num, n, read))
				args = append(args, fmt.Sprintf("%s = required(%s, %q)", n, n, f.Desc.FullName()))
				writes = append(writes, formatKotlinWrite(f, num, "value."+n))
			default:
				locals = append(locals, fmt.Sprintf("var %s = %s", n, zero))
				reads = append(reads, fmt.Sprintf("%d -> %s = %s", num, n, read))
				args = append(args, n+" = "+n)
				writes = append(writes, formatKotlinWrite(f, num, "value."+n))
			}
		}
		args = []string{name + "(" + strings.Join(args, ", ") + ")"}
	}
	fmt.Fprintf(b, "%soverride fun read(r: ProtoReader): %s {\n", in, name)
	for _, l := range locals {
		fmt.Fprintf(b, "%s    %s\n", in, l)
	}
	fmt.Fprintf(b, "%s    while (true) {\n%s        val tag = r.next() ?: break\n%s        when (tag ushr 3) {\n", in, in, in)
	for _, r := range reads {
		fmt.Fprintf(b, "%s            %s\n", in, r)
	}
	fmt.Fprintf(b, "%s            else -> r.skip(tag)\n%s        }\n%s    }\n%s    return %s\n%s}\n\n", in, in, in, in, args[0], in)
	fmt.Fprintf(b, "%soverride fun write(w: ProtoWriter, value: %s) {\n%s    %s\n%s}\n", in, name, in,
		strings.Join(writes, "\n"+in+"    "), in)
}

func formatKotlinCodec(f *protogen.Field) string {
	if f.Message.Desc.FullName() == privacy.Timestamp {
		return "TimestampCodec"
	}
	return formatTypeName(f.Message.Desc)
}

func formatKotlinRead(f *protogen.Field) string {
	switch {
	case f.Message != nil:
		return "r.message(" + formatKotlinCodec(f) + ")"
	case f.Enum != nil:
		return "r.enumValue(" + formatTypeName(f.Enum.Desc) + ".entries)"
	}
	return "r." + scalars[f.Desc.Kind()].read + "()"
}

func formatKotlinWrite(f *protogen.Field, num any, value string) string {
	switch {
	case f.Message != nil:
		return fmt.Sprintf("w.message(%d, %s, %s)", num, value, formatKotlinCodec(f))
	case f.Enum != nil:
		return fmt.Sprintf("w.enumValue(%d, %s)", num, value)
	}
	return fmt.Sprintf("w.%s(%d, %s)", scalars[f.Desc.Kind()].read, num, value)
}

func formatKotlinName(s string) string {
	if lang.IsKotlinKeyword(s) {
		return "`" + s + "`"
	}
	return s
}
