package tokens

import (
	"fmt"
	"strings"

	"telephone.computer/tools/internal/lang"
)

// generateSwift writes Tokens.swift. A colour is a ShapeStyle's static member, so a feature writes
// .foregroundStyle(.textPrimary) and never names Color; each is made once, in Palette. Every other family is an enum in
// Tokens, as Tokens.Space.x4. Every declaration is nonisolated, against DesignSystem's default of the main actor, and
// every value Sendable, so nonisolated code such as a Shape's path(in:) reads them.
func generateSwift(name string, families []family) string {
	var b strings.Builder
	fmt.Fprintf(&b, "// %s\n\nimport SwiftUI\nimport UIKit\n", formatHeader(name))
	var rest []family
	for _, f := range families {
		if !f.isOn(ios) {
			continue
		}
		if f.key != "color" {
			rest = append(rest, f)
			continue
		}
		b.WriteString("\n" + lang.FormatDoc(f.doc, "", "//"))
		b.WriteString("nonisolated extension ShapeStyle where Self == Color {\n")
		for _, t := range f.tokens {
			if t.value[ios] != nil {
				b.WriteString(lang.FormatDoc(t.group, "    ", "//") + lang.FormatDoc(t.doc, "    ", "///"))
				fmt.Fprintf(&b, "    public static var %s: Color { Palette.%[1]s }\n", t.name)
			}
		}
		b.WriteString("}\n\n/// The colours above, each made once: a ShapeStyle's static member is computed on every read.\n")
		b.WriteString("nonisolated private enum Palette {\n")
		for _, t := range f.tokens {
			if c, ok := t.value[ios].(colourValue); ok {
				fmt.Fprintf(&b, "    static let %s = %s\n", t.name, formatSwiftColour(c))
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
		b.WriteString(lang.FormatDoc(f.doc, "    ", "///"))
		fmt.Fprintf(&b, "    nonisolated public enum %s {\n", strings.ToUpper(f.key[:1])+f.key[1:])
		for _, t := range f.tokens {
			if t.value[ios] == nil {
				continue
			}
			b.WriteString(lang.FormatDoc(t.group, "        ", "//") + lang.FormatDoc(t.doc, "        ", "///"))
			switch v := t.value[ios].(type) {
			case iosTypeValue:
				fmt.Fprintf(&b, "        public static let %s = %s\n", t.name, formatSwiftFont(v, v.weight))
				b.WriteString(lang.FormatDoc(formatSwiftStrongDoc(t.name, v.weight == v.strong), "        ", "///"))
				fmt.Fprintf(&b, "        public static let %sStrong = %s\n", t.name, formatSwiftFont(v, v.strong))
			case lengthValue:
				fmt.Fprintf(&b, "        public static let %s: CGFloat = %s\n", t.name, formatDecimal(float64(v)))
			case countValue:
				fmt.Fprintf(&b, "        public static let %s = %d\n", t.name, v)
			case shareValue:
				fmt.Fprintf(&b, "        public static let %s: CGFloat = %s\n", t.name, formatDecimal(float64(v)))
			case springValue:
				fmt.Fprintf(&b, "        public static let %s = spring(dampingRatio: %s, stiffness: %s)\n", t.name,
					formatDecimal(v.dampingRatio), formatDecimal(v.stiffness))
			case pauseValue:
				fmt.Fprintf(&b, "        public static let %s: Duration = .milliseconds(%d)\n", t.name, v)
			}
		}
		b.WriteString("    }\n")
		if f.key == "typography" {
			b.WriteString(generateSwiftTextStyles(f.tokens))
		}
	}
	b.WriteString("}\n")
	b.WriteString(swiftHelpers)
	return b.String()
}

// generateSwiftTextStyles writes the text style each type role grows with, in SwiftUI's terms and UIKit's, so a length
// that grows with a role's text names the role and never restates its style. A role at a fixed size grows with none.
func generateSwiftTextStyles(roles []token) string {
	var swiftUI, uiKit strings.Builder
	for _, t := range roles {
		if v, ok := t.value[ios].(iosTypeValue); ok && v.size == 0 {
			fmt.Fprintf(&swiftUI, "        public static let %s = Font.TextStyle.%s\n", t.name, v.style)
			fmt.Fprintf(&uiKit, "        public static let %s = UIFont.TextStyle.%s\n", t.name, formatUIKitStyle(v.style))
		}
	}
	if swiftUI.Len() == 0 {
		return ""
	}
	return "\n    /// The text style each type role grows with under Dynamic Type, for a length that grows with the role's\n" +
		"    /// text, as @ScaledMetric(relativeTo: Tokens.TextStyle.body) does. A role at a fixed size has none.\n" +
		"    nonisolated public enum TextStyle {\n" + swiftUI.String() + "    }\n\n" +
		"    /// The same text styles as UIKit names them, for UIFontMetrics and UIFont.preferredFont.\n" +
		"    nonisolated public enum UIKitTextStyle {\n" + uiKit.String() + "    }\n"
}

// formatUIKitStyle returns a SwiftUI text style as UIKit names it: the same name, but for two.
func formatUIKitStyle(style string) string {
	switch style {
	case "title":
		return "title1"
	case "caption":
		return "caption1"
	}
	return style
}

// formatSwiftStrongDoc says what a type role's strong variant is: a heavier weight, or the same font where the role's
// weight is its emphasis already.
func formatSwiftStrongDoc(name string, same bool) string {
	if same {
		return name + " with its emphasis: the same font, as " + name + "'s weight is its emphasis already."
	}
	return name + " with its emphasis: a heavier weight, the same size."
}

func formatSwiftColour(c colourValue) string {
	switch {
	case c.system != "":
		return "Color(uiColor: ." + c.system + ")"
	case c.light == c.dark && c.contrast == nil:
		return "Color(uiColor: " + formatSwiftRGB(c.light) + ")"
	case c.contrast == nil:
		return fmt.Sprintf("dynamic(light: %s, dark: %s)", formatSwiftRGB(c.light), formatSwiftRGB(c.dark))
	}
	return fmt.Sprintf("dynamic(light: %s, dark: %s, contrastLight: %s, contrastDark: %s)", formatSwiftRGB(c.light),
		formatSwiftRGB(c.dark), formatSwiftRGB(c.contrast[0]), formatSwiftRGB(c.contrast[1]))
}

func formatSwiftRGB(c rgbaValue) string {
	if c.a == 1 {
		return fmt.Sprintf("rgb(0x%02X%02X%02X)", c.r, c.g, c.b)
	}
	return fmt.Sprintf("rgb(0x%02X%02X%02X, %s)", c.r, c.g, c.b, formatDecimal(c.a))
}

// formatSwiftFont returns a type role at a weight: its text style, which grows with Dynamic Type, or its fixed size.
func formatSwiftFont(t iosTypeValue, weight string) string {
	if t.size > 0 {
		return fmt.Sprintf("Font.system(size: %s, weight: .%s)", formatDecimal(t.size), weight)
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
