package tokens

import (
	"fmt"
	"maps"
	"slices"
	"strings"

	"telephone.computer/tools/codegen/lang"
)

// kotlin writes Tokens.kt. Compose's colours do not follow the appearance themselves, so the colours are one
// TokenColors per appearance, Tokens.light and Tokens.dark; every other family is an object in Tokens, as
// Tokens.Space.x4. designsystem's theme hands them to MaterialExpressiveTheme. Its comments are // comments, as the
// core's plugin writes them, so no text a token's comment holds can end one early.
func kotlin(name string, families []family, pkg string) string {
	var b, body strings.Builder
	imports := map[string]bool{}
	for _, f := range families {
		if !f.on(android) {
			continue
		}
		if f.key == "color" {
			kotlinColours(&b, &body, f, imports)
			continue
		}
		if body.Len() > 0 {
			body.WriteString("\n")
		}
		body.WriteString(lang.Doc(f.doc, "    ", "//"))
		fmt.Fprintf(&body, "    object %s {\n", strings.ToUpper(f.key[:1])+f.key[1:])
		for _, t := range f.tokens {
			if t.value[android] == nil {
				continue
			}
			body.WriteString(lang.Doc(t.group, "        ", "//") + lang.Doc(t.doc, "        ", "//"))
			switch v := t.value[android].(type) {
			case androidTypeValue:
				fmt.Fprintf(&body, "        val %s = %s\n", t.name, kotlinText(v, v.weight))
				body.WriteString(lang.Doc(formatSwiftStrongDoc(t.name, v.weight == v.strong), "        ", "//"))
				fmt.Fprintf(&body, "        val %sStrong = %s\n", t.name, kotlinText(v, v.strong))
				for _, i := range []string{"ui.text.TextStyle", "ui.text.font.FontWeight", "ui.text.style.LineBreak", "ui.unit.sp"} {
					imports["androidx.compose."+i] = true
				}
			case lengthValue:
				fmt.Fprintf(&body, "        val %s = %s\n", t.name, kotlinUnit(float64(v), "dp"))
				imports["androidx.compose.ui.unit.dp"] = true
			case countValue:
				fmt.Fprintf(&body, "        val %s = %d\n", t.name, v)
			case shareValue:
				fmt.Fprintf(&body, "        val %s = %sf\n", t.name, decimal(float64(v)))
			case springValue:
				fmt.Fprintf(&body, "        fun <T> %s(): SpringSpec<T> = spring(dampingRatio = %sf, stiffness = %sf)\n", t.name,
					decimal(v.dampingRatio), decimal(v.stiffness))
				imports["androidx.compose.animation.core.SpringSpec"] = true
				imports["androidx.compose.animation.core.spring"] = true
			}
		}
		body.WriteString("    }\n")
	}
	var out strings.Builder
	fmt.Fprintf(&out, "// %s\n\npackage %s\n\n", header(name), pkg)
	for _, i := range slices.Sorted(maps.Keys(imports)) {
		fmt.Fprintf(&out, "import %s\n", i)
	}
	out.WriteString(b.String())
	fmt.Fprintf(&out, "\n// The design tokens (RFC 6.5), from %s.\nobject Tokens {\n", name)
	out.WriteString(body.String())
	out.WriteString("}\n")
	return out.String()
}

// kotlinColours writes the TokenColors class, before Tokens, and its two instances, at the head of Tokens' body.
func kotlinColours(b, body *strings.Builder, f family, imports map[string]bool) {
	imports["androidx.compose.runtime.Immutable"] = true
	imports["androidx.compose.ui.graphics.Color"] = true
	b.WriteString("\n" + lang.Doc(f.doc, "", "//"))
	b.WriteString("// The colour roles of one appearance: Tokens.light or Tokens.dark.\n@Immutable\n")
	b.WriteString("class TokenColors internal constructor(\n")
	for _, t := range f.tokens {
		if t.value[android] != nil {
			b.WriteString(lang.Doc(t.group, "    ", "//") + lang.Doc(t.doc, "    ", "//"))
			fmt.Fprintf(b, "    val %s: Color,\n", t.name)
		}
	}
	b.WriteString(")\n")
	for i, look := range shapeAppearances {
		if i > 0 {
			body.WriteString("\n")
		}
		fmt.Fprintf(body, "    // The colours of the %s appearance.\n    val %[1]s =\n        TokenColors(\n", look)
		for _, t := range f.tokens {
			if c, ok := t.value[android].(colourValue); ok {
				fmt.Fprintf(body, "            %s = %s,\n", t.name, kotlinColour([2]rgbaValue{c.light, c.dark}[i]))
			}
		}
		body.WriteString("        )\n")
	}
}

func kotlinColour(c rgbaValue) string {
	argb := fmt.Sprintf("Color(0xFF%02X%02X%02X)", c.r, c.g, c.b)
	if c.a == 1 {
		return argb
	}
	return argb + ".copy(alpha = " + decimal(c.a) + "f)"
}

// kotlinText is a type role at a weight, on Material's scale.
func kotlinText(t androidTypeValue, weight int) string {
	return fmt.Sprintf("TextStyle(fontSize = %s, lineHeight = %s, fontWeight = FontWeight.W%d, letterSpacing = %s, "+
		"lineBreak = LineBreak.%s)", kotlinUnit(t.size, "sp"), kotlinUnit(t.leading, "sp"), weight,
		kotlinUnit(t.tracking, "sp"), strings.ToUpper(t.lineBreak[:1])+t.lineBreak[1:])
}

// kotlinUnit is a number in a unit, as 16.dp or (-0.25).sp.
func kotlinUnit(v float64, unit string) string {
	if v < 0 {
		return "(" + decimal(v) + ")." + unit
	}
	return decimal(v) + "." + unit
}
