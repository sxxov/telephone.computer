package tokens

import (
	"fmt"
	"strings"

	"telephone.computer/tools/codegen/lang"
)

// swift writes Tokens.swift. A colour is a ShapeStyle's static member, so a feature writes .foregroundStyle(.textPrimary)
// and never names Color; each is made once, in Palette. Every other family is an enum in Tokens, as Tokens.Space.x4.
// Every declaration is nonisolated, against DesignSystem's default of the main actor, and every value Sendable, so
// nonisolated code such as a Shape's path(in:) reads them.
func swift(name string, families []family) string {
	var b strings.Builder
	fmt.Fprintf(&b, "// %s\n\nimport SwiftUI\nimport UIKit\n", header(name))
	var rest []family
	for _, f := range families {
		if !f.on(ios) {
			continue
		}
		if f.key != "color" {
			rest = append(rest, f)
			continue
		}
		b.WriteString("\n" + lang.Doc(f.doc, "", "//"))
		b.WriteString("nonisolated extension ShapeStyle where Self == Color {\n")
		for _, t := range f.tokens {
			if t.value[ios] != nil {
				b.WriteString(lang.Doc(t.group, "    ", "//") + lang.Doc(t.doc, "    ", "///"))
				fmt.Fprintf(&b, "    public static var %s: Color { Palette.%[1]s }\n", t.name)
			}
		}
		b.WriteString("}\n\n/// The colours above, each made once: a ShapeStyle's static member is computed on every read.\n")
		b.WriteString("nonisolated private enum Palette {\n")
		for _, t := range f.tokens {
			if c, ok := t.value[ios].(colour); ok {
				fmt.Fprintf(&b, "    static let %s = %s\n", t.name, swiftColour(c))
			}
		}
		b.WriteString("}\n")
	}
	fmt.Fprintf(&b, "\n/// The design tokens other than colours (RFC 6.5), from %s.\n", name)
	b.WriteString("nonisolated public enum Tokens {\n")
	for i, f := range rest {
		if i > 0 {
			b.WriteString("\n")
		}
		b.WriteString(lang.Doc(f.doc, "    ", "///"))
		fmt.Fprintf(&b, "    nonisolated public enum %s {\n", strings.ToUpper(f.key[:1])+f.key[1:])
		for _, t := range f.tokens {
			if t.value[ios] == nil {
				continue
			}
			b.WriteString(lang.Doc(t.group, "        ", "//") + lang.Doc(t.doc, "        ", "///"))
			switch v := t.value[ios].(type) {
			case iosType:
				fmt.Fprintf(&b, "        public static let %s = %s\n", t.name, swiftFont(v, v.weight))
				b.WriteString(lang.Doc(strongDoc(t.name, v.weight == v.strong), "        ", "///"))
				fmt.Fprintf(&b, "        public static let %sStrong = %s\n", t.name, swiftFont(v, v.strong))
			case length:
				fmt.Fprintf(&b, "        public static let %s: CGFloat = %s\n", t.name, decimal(float64(v)))
			case count:
				fmt.Fprintf(&b, "        public static let %s = %d\n", t.name, v)
			case share:
				fmt.Fprintf(&b, "        public static let %s: CGFloat = %s\n", t.name, decimal(float64(v)))
			case spring:
				fmt.Fprintf(&b, "        public static let %s = spring(dampingRatio: %s, stiffness: %s)\n", t.name,
					decimal(v.dampingRatio), decimal(v.stiffness))
			}
		}
		b.WriteString("    }\n")
	}
	b.WriteString("}\n")
	b.WriteString(swiftHelpers)
	return b.String()
}

// strongDoc says what a type role's strong variant is: a heavier weight, or the same font where the role's weight is
// its emphasis already.
func strongDoc(name string, same bool) string {
	if same {
		return name + " with its emphasis: the same font, as " + name + "'s weight is its emphasis already."
	}
	return name + " with its emphasis: a heavier weight, the same size."
}

func swiftColour(c colour) string {
	switch {
	case c.system != "":
		return "Color(uiColor: ." + c.system + ")"
	case c.light == c.dark && c.contrast == nil:
		return "Color(uiColor: " + swiftRGB(c.light) + ")"
	case c.contrast == nil:
		return fmt.Sprintf("dynamic(light: %s, dark: %s)", swiftRGB(c.light), swiftRGB(c.dark))
	}
	return fmt.Sprintf("dynamic(light: %s, dark: %s, contrastLight: %s, contrastDark: %s)", swiftRGB(c.light),
		swiftRGB(c.dark), swiftRGB(c.contrast[0]), swiftRGB(c.contrast[1]))
}

func swiftRGB(c rgba) string {
	if c.a == 1 {
		return fmt.Sprintf("rgb(0x%02X%02X%02X)", c.r, c.g, c.b)
	}
	return fmt.Sprintf("rgb(0x%02X%02X%02X, %s)", c.r, c.g, c.b, decimal(c.a))
}

// swiftFont is a type role at a weight: its text style, which grows with Dynamic Type, or its fixed size.
func swiftFont(t iosType, weight string) string {
	if t.size > 0 {
		return fmt.Sprintf("Font.system(size: %s, weight: .%s)", decimal(t.size), weight)
	}
	return fmt.Sprintf("Font.system(.%s, weight: .%s)", t.style, weight)
}

// swiftHelpers make the values above. UIColor(red:green:blue:alpha:) is sRGB, as the tokens are written; a grey made
// with UIColor(white:) would be in a grey colour space and drawn a shade apart.
const swiftHelpers = `
/// A colour, 0xRRGGBB in sRGB, at an opacity.
nonisolated private func rgb(_ value: UInt32, _ alpha: CGFloat = 1) -> UIColor {
    UIColor(
        red: CGFloat(value >> 16 & 0xFF) / 255,
        green: CGFloat(value >> 8 & 0xFF) / 255,
        blue: CGFloat(value & 0xFF) / 255,
        alpha: alpha,
    )
}

/// A colour that follows the appearance, and Increase Contrast where it has values for it.
nonisolated private func dynamic(
    light: UIColor,
    dark: UIColor,
    contrastLight: UIColor? = nil,
    contrastDark: UIColor? = nil
) -> Color {
    Color(
        uiColor: UIColor { traits in
            let high = traits.accessibilityContrast == .high
            if traits.userInterfaceStyle == .dark {
                return high ? contrastDark ?? dark : dark
            }
            return high ? contrastLight ?? light : light
        }
    )
}

/// A spring as Compose's spring(dampingRatio, stiffness) is: a mass of 1, damped at dampingRatio of critical.
nonisolated private func spring(dampingRatio: Double, stiffness: Double) -> Spring {
    Spring(mass: 1, stiffness: stiffness, damping: 2 * dampingRatio * stiffness.squareRoot())
}
`
